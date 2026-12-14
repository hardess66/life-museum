const crypto = require('node:crypto');
const { failure } = require('./shared/services/operations');
const { permissionFor } = require('./permissions');

const DAY = 86400000;
const ALLOWED_SNAPSHOT_HOSTS = new Set([
  'mp.weixin.qq.com',
  'baike.baidu.com',
  'wapbaike.baidu.com',
  'zh.wikipedia.org',
  'zh.m.wikipedia.org'
]);

function parseAllowedUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch (e) {
    failure('VALIDATION_ERROR', '请输入有效的微信公众号或百科链接');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    failure('VALIDATION_ERROR', '仅支持公开的 HTTPS 微信公众号或百科链接');
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_SNAPSHOT_HOSTS.has(host)) {
    failure('VALIDATION_ERROR', '当前仅支持抓取微信公众号推文（mp.weixin.qq.com）或百科词条链接');
  }
  return { url: parsed.toString(), host, isWechat: host === 'mp.weixin.qq.com' };
}

function decodeHtml(text) {
  return String(text || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&');
}

function extractArticleFromHtml(html, isWechat) {
  const raw = String(html || '');
  const titleMatch =
    raw.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
    raw.match(/<h1[^>]*id=["']activity-name["'][^>]*>([\s\S]*?)<\/h1>/i) ||
    raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const authorMatch =
    raw.match(/<meta[^>]+name=["']author["'][^>]+content=["']([^"']+)["']/i) ||
    raw.match(/<a[^>]*id=["']js_name["'][^>]*>([\s\S]*?)<\/a>/i);
  let body = '';
  if (isWechat) {
    const m = raw.match(/<div[^>]*id=["']js_content["'][^>]*>([\s\S]*?)<\/div>\s*(?:<script|<div[^>]*id=["']js_tags|<div[^>]*class=["']ct_mpda)/i) ||
      raw.match(/<div[^>]*id=["']js_content["'][^>]*>([\s\S]*?)<\/div>/i);
    body = m ? m[1] : raw;
  } else {
    const m = raw.match(/<div[^>]*class=["'][^"']*(?:lemma-summary|main-content|mw-parser-output)[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    body = m ? m[1] : raw;
  }
  const cleaned = decodeHtml(
    body
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|section|h1|h2|h3|h4|li|blockquote)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/\r/g, '')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 30000);

  const title = decodeHtml((titleMatch && titleMatch[1]) || '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  const author = decodeHtml((authorMatch && authorMatch[1]) || '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
  return { title: title || '网页纪念文章', author, content: cleaned };
}

function createMemorials({ store, media, ai, access, id, validId, audit, fetcher }) {
  const httpFetch = fetcher || (typeof fetch === 'function' ? fetch : null);

  async function listMemorials(userId, data) {
    const { head, member } = await access(userId, data.personId);
    const rows = (await store.all('memorials', { personId: head.id }))
      .filter(r => !r.deletedAt)
      .sort((a, b) => b.createdAt - a.createdAt);
    const published = rows.filter(r => r.status === 'published');
    const pending = member.permission === 'owner' ? rows.filter(r => r.status === 'pending') : [];
    const invites =
      member.permission === 'owner'
        ? (await store.all('memorialInvites', { personId: head.id }))
            .filter(i => !i.revoked && !i.usedBy && i.expiresAt > Date.now())
            .sort((a, b) => b.createdAt - a.createdAt)
            .map(i => ({ id: i.id, note: i.note || '', expiresAt: i.expiresAt, createdAt: i.createdAt }))
        : [];
    return {
      canManage: member.permission === 'owner',
      canWrite: member.role !== 'viewer',
      memorials: published.map(r => ({
        id: r.id,
        personId: r.personId,
        title: r.title,
        content: r.content,
        authorName: r.authorName,
        authorRelation: r.authorRelation || '',
        sourceType: r.sourceType || 'original',
        sourceUrl: r.sourceUrl || '',
        isWechatArticle: !!r.isWechatArticle,
        snapshotAt: r.snapshotAt || 0,
        createdAt: r.createdAt,
        canDelete: member.permission === 'owner' || r.createdBy === userId
      })),
      pending: pending.map(r => ({
        id: r.id,
        title: r.title,
        content: r.content,
        authorName: r.authorName,
        authorRelation: r.authorRelation || '',
        createdAt: r.createdAt
      })),
      invites
    };
  }

  async function saveMemorial(userId, data) {
    const { head, member } = await access(userId, data.personId);
    if (member.role === 'viewer') failure('FORBIDDEN', '需要贡献或管理权限才能添加纪念文章');
    if (!validId(data.requestId)) failure('VALIDATION_ERROR', '请求标识不正确');
    const title = String(data.title || '').trim();
    const content = String(data.content || '').trim();
    const authorName = String(data.authorName || '').trim();
    const authorRelation = String(data.authorRelation || '').trim().slice(0, 30);
    if (!title || title.length > 80) failure('VALIDATION_ERROR', '文章标题请填写 1–80 字');
    if (!content || content.length > 30000) failure('VALIDATION_ERROR', '纪念长文请填写 1–30000 字');
    if (!authorName || authorName.length > 40) failure('VALIDATION_ERROR', '请填写原作者署名（1–40 字）');
    const sourceType = ['original', 'ocr', 'wechat', 'baike'].includes(data.sourceType) ? data.sourceType : 'original';
    let sourceUrl = '';
    let isWechatArticle = false;
    if (data.sourceUrl) {
      const checked = parseAllowedUrl(data.sourceUrl);
      sourceUrl = checked.url;
      isWechatArticle = checked.isWechat;
    }
    const key = id('memorial', head.id + ':' + userId + ':' + data.requestId);
    const status = member.permission === 'owner' ? 'published' : 'pending';
    const item = await store.transaction(async tx => {
      const existing = await tx.get('memorials', key);
      if (existing) return existing;
      const now = Date.now();
      const row = {
        id: key,
        familyId: head.familyId,
        personId: head.id,
        title,
        content,
        authorName,
        authorRelation,
        sourceType,
        sourceUrl,
        isWechatArticle,
        snapshotAt: sourceUrl ? now : 0,
        status,
        createdBy: userId,
        createdAt: now,
        updatedAt: now,
        deletedAt: null
      };
      await tx.set('memorials', key, row);
      if (status === 'pending' && head.ownerId && head.ownerId !== userId) {
        const noticeKey = id('notice', 'memorial:' + key + ':' + head.ownerId);
        await tx.set('familyNotices', noticeKey, {
          id: noticeKey,
          kind: 'family',
          subKind: 'memorial',
          familyId: head.familyId,
          personId: head.id,
          userId: head.ownerId,
          title: '新纪念文章待审核：《' + title.slice(0, 24) + '》',
          dueAt: now,
          read: false
        });
      }
      if (audit) {
        await audit.record(tx, {
          familyId: head.familyId,
          personId: head.id,
          scope: 'archive',
          actorId: userId,
          action: 'memorial_saved',
          summary: (status === 'published' ? '收入纪念文章' : '提交纪念文章待审') + '《' + title.slice(0, 24) + '》'
        });
      }
      return row;
    });
    return { memorial: item };
  }

  async function deleteMemorial(userId, data) {
    const { head, member } = await access(userId, data.personId);
    if (!validId(data.memorialId)) failure('VALIDATION_ERROR', '文章标识不正确');
    await store.transaction(async tx => {
      const row = await tx.get('memorials', data.memorialId);
      if (!row || row.personId !== head.id || row.deletedAt) failure('NOT_FOUND', '文章不存在');
      if (member.permission !== 'owner' && row.createdBy !== userId) {
        failure('FORBIDDEN', '只有档案管理人或上传者可以删除');
      }
      await tx.set('memorials', row.id, { ...row, deletedAt: Date.now() });
      if (audit) {
        await audit.record(tx, {
          familyId: head.familyId,
          personId: head.id,
          scope: 'archive',
          actorId: userId,
          action: 'memorial_deleted',
          summary: '删除了纪念文章《' + row.title.slice(0, 24) + '》'
        });
      }
    });
    return { deleted: true };
  }

  async function ocrMemorialPhoto(userId, data) {
    const { head, member } = await access(userId, data.personId);
    if (member.role === 'viewer') failure('FORBIDDEN', '没有识图权限');
    if (!validId(data.assetId)) failure('VALIDATION_ERROR', '图片标识不正确');
    const asset = await store.get('assets', data.assetId);
    if (!asset || asset.kind !== 'photo' || asset.personId !== head.id || asset.status !== 'ready') {
      failure('INVALID_ASSET', '手稿照片尚未完成校验');
    }
    if (!ai || !ai.ocrImage) failure('AI_NOT_CONFIGURED', '当前环境未启用手稿拍照识别，请先手动输入或配置模型');
    const buffer = await media.download(asset.fileID);
    const text = await ai.ocrImage(buffer);
    return { text };
  }

  async function fetchArticleSnapshot(userId, data) {
    const { member } = await access(userId, data.personId);
    if (member.role === 'viewer') failure('FORBIDDEN', '没有抓取文章的权限');
    const parsed = parseAllowedUrl(data.url);
    if (!httpFetch) failure('VALIDATION_ERROR', '当前运行环境不支持抓取网页快照');
    let response;
    try {
      response = await httpFetch(parsed.url, {
        method: 'GET',
        redirect: 'manual',
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LifeMuseumSnapshot/1.0)' }
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers && response.headers.get && response.headers.get('location');
        if (!location) failure('VALIDATION_ERROR', '链接重定向无效，请复制最终文章链接');
        const nextUrl = parseAllowedUrl(new URL(location, parsed.url).toString());
        response = await httpFetch(nextUrl.url, {
          method: 'GET',
          redirect: 'manual',
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LifeMuseumSnapshot/1.0)' }
        });
      }
    } catch (e) {
      if (e.code) throw e;
      failure('VALIDATION_ERROR', '无法抓取该网页，请检查链接或直接复制正文保存');
    }
    if (!response || !response.ok) failure('VALIDATION_ERROR', '网页暂不可访问，请直接复制正文保存');
    const html = await response.text();
    const extracted = extractArticleFromHtml(html, parsed.isWechat);
    if (!extracted.content) failure('VALIDATION_ERROR', '未能从页面识别正文，请直接复制正文保存');
    return {
      title: extracted.title,
      authorName: extracted.author || (parsed.isWechat ? '微信公众号作者' : '百科词条'),
      content: extracted.content,
      sourceType: parsed.isWechat ? 'wechat' : 'baike',
      sourceUrl: parsed.url,
      isWechatArticle: parsed.isWechat
    };
  }

  // Single-use external friend/colleague contribution link (no family membership required)
  async function createMemorialInvite(userId, data) {
    const { head, member } = await access(userId, data.personId);
    if (member.permission !== 'owner') failure('FORBIDDEN', '只有档案管理人可以生成外姓亲友征集链接');
    const note = String(data.note || '').trim().slice(0, 120);
    const secret = crypto.randomBytes(24).toString('hex');
    const tokenId = id('minvite', secret);
    const expiresAt = Date.now() + 14 * DAY;
    await store.set('memorialInvites', tokenId, {
      id: tokenId,
      familyId: head.familyId,
      personId: head.id,
      personName: head.person.name,
      inviterId: userId,
      note,
      expiresAt,
      usedBy: null,
      revoked: false,
      createdAt: Date.now()
    });
    const token = head.id + '.' + secret;
    return {
      id: tokenId,
      token,
      expiresAt,
      path: '/pages/memorial-submit/index?token=' + token
    };
  }

  async function readGuestToken(token, tx = store) {
    const parts = String(token || '').split('.');
    if (parts.length !== 2 || !validId(parts[0]) || !/^[a-f0-9]{48}$/.test(parts[1])) {
      failure('VALIDATION_ERROR', '征集链接格式不正确');
    }
    const invite = await tx.get('memorialInvites', id('minvite', parts[1]));
    if (!invite || invite.personId !== parts[0] || invite.revoked || invite.expiresAt <= Date.now()) {
      failure('NOT_FOUND', '征集链接已失效或已过期');
    }
    if (invite.usedBy) failure('NOT_FOUND', '该单次征集链接已使用');
    return invite;
  }

  async function previewMemorialInvite(userId, data) {
    const invite = await readGuestToken(data.token);
    const head = await store.get('people', invite.personId);
    if (!head || head.mergedPersonId) failure('NOT_FOUND', '档案已变更');
    return {
      personId: invite.personId,
      personName: head.person.name,
      note: invite.note || '',
      expiresAt: invite.expiresAt
    };
  }

  async function submitGuestMemorial(userId, data) {
    const title = String(data.title || '').trim();
    const content = String(data.content || '').trim();
    const authorName = String(data.authorName || '').trim();
    const authorRelation = String(data.authorRelation || '').trim().slice(0, 30);
    if (!title || title.length > 80) failure('VALIDATION_ERROR', '文章标题请填写 1–80 字');
    if (!content || content.length > 30000) failure('VALIDATION_ERROR', '纪念长文请填写 1–30000 字');
    if (!authorName || authorName.length > 40) failure('VALIDATION_ERROR', '请填写您的署名（1–40 字）');

    return store.transaction(async tx => {
      const invite = await readGuestToken(data.token, tx);
      const head = await tx.get('people', invite.personId);
      if (!head || head.mergedPersonId) failure('NOT_FOUND', '人物档案已变更');
      const now = Date.now();
      const key = id('memorial', 'guest:' + invite.id);
      await tx.set('memorials', key, {
        id: key,
        familyId: head.familyId,
        personId: head.id,
        title,
        content,
        authorName,
        authorRelation: authorRelation || '亲友',
        sourceType: 'guest',
        sourceUrl: '',
        isWechatArticle: false,
        snapshotAt: 0,
        status: 'pending',
        createdBy: userId,
        inviteId: invite.id,
        createdAt: now,
        updatedAt: now,
        deletedAt: null
      });
      await tx.set('memorialInvites', invite.id, { ...invite, usedBy: userId, usedAt: now });
      const recipient = head.ownerId || invite.inviterId;
      if (recipient) {
        const noticeKey = id('notice', 'guestmem:' + key + ':' + recipient);
        await tx.set('familyNotices', noticeKey, {
          id: noticeKey,
          kind: 'family',
          subKind: 'memorial',
          familyId: head.familyId,
          personId: head.id,
          userId: recipient,
          title: authorName + '投递了纪念文章《' + title.slice(0, 20) + '》，请审核入馆',
          dueAt: now,
          read: false
        });
      }
      if (audit) {
        await audit.record(tx, {
          familyId: head.familyId,
          personId: head.id,
          scope: 'archive',
          actorId: userId,
          action: 'guest_memorial_submitted',
          summary: authorName + '通过征集链接投稿《' + title.slice(0, 24) + '》'
        });
      }
      return { submitted: true, memorialId: key };
    });
  }

  async function reviewGuestMemorial(userId, data) {
    const { head, member } = await access(userId, data.personId);
    if (member.permission !== 'owner') failure('FORBIDDEN', '只有档案管理人可以审核纪念文章');
    if (!validId(data.memorialId)) failure('VALIDATION_ERROR', '文章标识不正确');
    return store.transaction(async tx => {
      const current = await tx.get('people', head.id);
      const membership = await tx.get('memberships', id('membership', head.familyId + ':' + userId));
      if (permissionFor(membership, current, userId) !== 'owner') failure('FORBIDDEN', '档案权限已变更');
      const row = await tx.get('memorials', data.memorialId);
      if (!row || row.personId !== head.id || row.deletedAt) failure('NOT_FOUND', '投稿不存在');
      if (row.status !== 'pending') return { status: row.status };
      const approve = data.approve === true;
      const next = approve
        ? { ...row, status: 'published', reviewedBy: userId, reviewedAt: Date.now(), updatedAt: Date.now() }
        : { ...row, status: 'rejected', deletedAt: Date.now(), reviewedBy: userId, reviewedAt: Date.now() };
      await tx.set('memorials', row.id, next);
      if (audit) {
        await audit.record(tx, {
          familyId: head.familyId,
          personId: head.id,
          scope: 'archive',
          actorId: userId,
          action: approve ? 'memorial_approved' : 'memorial_rejected',
          summary: (approve ? '审核通过并收入' : '退回') + '纪念文章《' + row.title.slice(0, 24) + '》'
        });
      }
      return { status: next.status };
    });
  }

  return {
    actions: {
      listMemorials,
      saveMemorial,
      deleteMemorial,
      ocrMemorialPhoto,
      fetchArticleSnapshot,
      createMemorialInvite,
      previewMemorialInvite,
      submitGuestMemorial,
      reviewGuestMemorial
    },
    extractArticleFromHtml,
    parseAllowedUrl
  };
}

module.exports = { createMemorials, extractArticleFromHtml, parseAllowedUrl };
