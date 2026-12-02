const crypto = require('node:crypto');
const { failure } = require('./shared/services/operations');
const { permissionFor, storyOwner } = require('./permissions');

const DAY = 86400000;
const denied = () => failure('NOT_FOUND', '故事已撤回或无法查看');
const publicComment = (row, userId, canManage) => ({
  id: row.id,
  parentId: row.parentId,
  eventId: row.eventId,
  text: row.text,
  authorName: row.authorName,
  seconds: row.seconds,
  createdAt: row.createdAt,
  likeCount: row.likes.length,
  liked: row.likes.includes(userId),
  canDelete: row.authorId === userId || canManage
});

// The recorder uses 16 kHz MPEG-2 Layer III. Count frames rather than trusting
// a duration supplied by the phone. Some encoders prefix an ID3v2 header.
function recording(base64) {
  if (typeof base64 !== 'string' || base64.length > 920000) failure('INVALID_AUDIO', '语音最多 60 秒');
  const bytes = Buffer.from(base64, 'base64');
  let offset = 0,
    samples = 0;
  if (bytes.subarray(0, 3).toString() === 'ID3' && bytes.length >= 10) {
    offset = 10 + bytes.subarray(6, 10).reduce((size, byte) => size * 128 + (byte & 127), 0);
  }
  const rates = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  while (offset + 4 <= bytes.length) {
    const b = bytes[offset + 1],
      c = bytes[offset + 2];
    const rate = rates[c >> 4];
    if (bytes[offset] !== 255 || (b & 254) !== 242 || ((c >> 2) & 3) !== 2 || !rate) break;
    const frame = Math.floor((72000 * rate) / 16000) + ((c >> 1) & 1);
    if (offset + frame > bytes.length) break;
    offset += frame;
    samples += 576;
  }
  // MP3 encoder padding can add up to two frames.
  if (!samples || samples > 16000 * 60 + 1152 || offset !== bytes.length)
    failure('INVALID_AUDIO', '请选择 60 秒以内的语音并重试');
  return { bytes, seconds: Math.min(60, Math.ceil(samples / 16000)) };
}

function storyActions({ store, media, access, stateFor, id, validId }) {
  const config = require('./reminders').configuration({
    REMINDER_TEMPLATE_ID: process.env.COMMENT_TEMPLATE_ID,
    REMINDER_TITLE_KEY: process.env.COMMENT_TITLE_KEY,
    REMINDER_TIME_KEY: process.env.COMMENT_TIME_KEY,
    REMINDER_STATE: process.env.REMINDER_STATE
  });
  async function subscribeComment(userId, data) {
    if (!config.templateId || data.templateId !== config.templateId || data.subscription !== 'accept')
      failure('VALIDATION_ERROR', '需要微信订阅授权');
    await store.transaction(async (tx) => {
      const u = await tx.get('users', userId);
      await tx.set('users', userId, { ...u, commentSubscription: config.templateId });
    });
    return { accepted: true };
  }
  async function target(userId, data) {
    const { head, member } = await access(userId, data.personId);
    const eventId = data.eventId || '';
    if (!eventId) return { head, member, event: null, eventId };
    const state = await stateFor(head);
    const event = state.events.find((e) => e.id === eventId && e.status === 'confirmed');
    if (!event) denied();
    return { head, member, event, eventId };
  }
  async function verify(tx, userId, head) {
    const current = await tx.get('people', head.id);
    const member = await tx.get('memberships', id('membership', head.familyId + ':' + userId));
    const family = await tx.get('families', head.familyId);
    if (!family || family.mergeLock || family.mergedInto || (current && current.mergedPersonId))
      failure('CONFLICT', '家庭变更中，请稍后重试');
    const permission = permissionFor(member, current, userId);
    if (permission === 'none' || !current || current.familyId !== head.familyId) denied();
    if (current.revision !== head.revision || current.purgeRecord)
      failure('CONFLICT', '故事已变化，请刷新后重试');
    return permission;
  }
  function likeView(rows, userId) {
    return { liked: rows.some(row => row.userId === userId), likeCount: rows.length, likeNames: rows.map(row => row.name) };
  }
  async function likeStory(userId, data) {
    const { head, eventId } = await target(userId, data);
    if (!eventId || typeof data.liked !== 'boolean') failure('VALIDATION_ERROR', '点赞参数不正确');
    const prior = await store.all('storyLikes', { personId: head.id, eventId, userId });
    const key = prior.length ? prior[0].id : id('like', [head.id, eventId, userId].join(':'));
    await store.transaction(async tx => {
      await verify(tx, userId, head);
      const row = await tx.get('storyLikes', key);
      if (data.liked && !row) {
        const user = await tx.get('users', userId);
        await tx.set('storyLikes', key, { id: key, familyId: head.familyId, personId: head.id, eventId, userId, name: user.nickname || '家人' });
      } else if (!data.liked && row) await tx.remove('storyLikes', key);
    });
    return likeView(await store.all('storyLikes', { personId: head.id, eventId }), userId);
  }
  async function commentList(userId, data) {
    const { head, member, eventId } = await target(userId, data);
    const rows = await store.all('comments', { personId: head.id, eventId });
    return {
      ...likeView(eventId ? await store.all('storyLikes', { personId: head.id, eventId }) : [], userId),
      templateId: config.templateId,
      comments: rows
        .filter((r) => !r.deletedAt)
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((r) => publicComment(r, userId, member.permission === 'owner'))
    };
  }
  async function museumFeedback(userId, data) {
    const { head } = await access(userId, data.personId);
    const state = await stateFor(head);
    const visible = new Set(state.events.filter((e) => e.status === 'confirmed').map((e) => e.id));
    const rows = (await store.all('comments', { personId: head.id }))
      .filter((r) => !r.deletedAt && (!r.eventId || visible.has(r.eventId)))
      .sort((a, b) => b.createdAt - a.createdAt);
    const counts = {};
    const likes = await store.all('storyLikes', { personId: head.id });
    for (const eventId of visible) {
      const comments = rows.filter(r => r.eventId === eventId);
      counts[eventId] = { ...likeView(likes.filter(r => r.eventId === eventId), userId),
        count: comments.length, comments: comments.slice(0, 3).map(r => publicComment(r, userId, false)) };
    }
    return { counts, recent: rows.length ? publicComment(rows[0], userId, false) : null };
  }
  async function addComment(userId, data) {
    const { head, eventId } = await target(userId, data);
    if (!validId(data.requestId)) failure('VALIDATION_ERROR', '请重新发送');
    const key = id('comment', userId + ':' + head.id + ':' + eventId + ':' + data.requestId);
    const text = typeof data.text === 'string' ? data.text.trim() : '';
    if (!!text === !!data.audio || text.length > 500)
      failure('VALIDATION_ERROR', '请录一段语音或输入 1–500 字');
    const previous = await store.get('comments', key);
    if (previous) return { id: key };
    const audio = data.audio && recording(data.audio);
    const user = await store.get('users', userId);
    const members = await store.all('memberships', { familyId: head.familyId });
    const identity = members.find((m) => m.personId === head.id);
    const owner = members.find((m) => m.role === 'owner');
    const recipient =
      head.claimedBy || (identity && identity.userId) || head.ownerId || (owner && owner.userId);
    const audioFileID = audio
      ? await media.upload('comment-audio/' + key + '/' + crypto.randomUUID() + '.mp3', audio.bytes)
      : '';
    const writeComment = async (tx) => {
      await verify(tx, userId, head);
      if (await tx.get('comments', key)) return null;
      if (data.parentId) {
        const parent = await tx.get('comments', data.parentId);
        if (
          !parent ||
          parent.personId !== head.id ||
          parent.eventId !== eventId ||
          parent.deletedAt ||
          parent.parentId
        )
          failure('VALIDATION_ERROR', '只能回复这一页的一级评论');
      }
      await tx.set('comments', key, {
        id: key,
        familyId: head.familyId,
        personId: head.id,
        eventId,
        authorId: userId,
        authorName: user.nickname || '家人',
        text,
        audioFileID,
        seconds: audio ? audio.seconds : 0,
        parentId: data.parentId || '',
        likes: [],
        createdAt: Date.now(),
        deletedAt: null,
        recipient: recipient === userId ? '' : recipient || '',
        readAt: null
      });
      if (recipient && recipient !== userId && config.templateId) {
        const u = await tx.get('users', recipient);
        const receiver = await tx.get('memberships', id('membership', head.familyId + ':' + recipient));
        if (
          u &&
          u.commentSubscription === config.templateId &&
          permissionFor(receiver, head, recipient) !== 'none'
        ) {
          await tx.set('users', recipient, { ...u, commentSubscription: null });
          return u.openid;
        }
      }
      return null;
    };
    let delivery;
    try {
      delivery = await store.transaction(writeComment);
    } finally {
      // Resolve ambiguous commits and duplicate sends before removing this attempt's private upload.
      if (audioFileID) {
        const saved = await store.get('comments', key);
        if (!saved || saved.audioFileID !== audioFileID) await media.remove(audioFileID);
      }
    }
    if (delivery) {
      try {
        await media.sendReminder({
          touser: delivery,
          templateId: config.templateId,
          page: 'pages/login/index?comments=1',
          miniprogramState: config.state,
          lang: 'zh_CN',
          data: {
            [config.titleKey]: { value: '有新的家人留言' },
            [config.timeKey]: {
              value: new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
            }
          }
        });
      } catch (e) {
        /* The original comment also provides the in-app notification. */
      }
    }
    return { id: key };
  }
  async function changeComment(userId, data) {
    const { head, eventId } = await target(userId, data);
    const removedAudio = await store.transaction(async (tx) => {
      const permission = await verify(tx, userId, head);
      const row = await tx.get('comments', data.commentId);
      if (!row || row.personId !== head.id || row.eventId !== eventId) denied();
      if (data.action === 'deleteComment') {
        if (row.authorId !== userId && permission !== 'owner')
          failure('FORBIDDEN', '只有评论人或故事管理人可以删除');
        if (!row.deletedAt)
          await tx.set('comments', row.id, { ...row, deletedAt: Date.now(), text: '', likes: [] });
        return row.audioFileID;
      } else {
        if (row.deletedAt) denied();
        const likes = row.likes.filter((u) => u !== userId);
        if (data.liked === true) likes.push(userId);
        await tx.set('comments', row.id, { ...row, likes });
      }
      return null;
    });
    if (removedAudio) {
      await media.remove(removedAudio);
      await store.transaction(async (tx) => {
        const row = await tx.get('comments', data.commentId);
        if (row && row.deletedAt && row.audioFileID === removedAudio)
          await tx.set('comments', row.id, { ...row, audioFileID: '' });
      });
    }
    return { ok: true };
  }
  async function purgeEvents(personId, eventIds) {
    for (const eventId of eventIds || []) {
      for (const row of await store.all('comments', { personId, eventId })) {
        if (row.audioFileID) await media.remove(row.audioFileID);
        await store.remove('comments', row.id);
      }
      for (const c of ['shares', 'storyNotices', 'storyLikes']) {
        for (const row of await store.all(c, { personId, eventId })) await store.remove(c, row.id);
      }
    }
  }
  async function commentAudio(userId, data) {
    const { head, eventId } = await target(userId, data);
    const row = await store.get('comments', data.commentId);
    if (!row || row.personId !== head.id || row.eventId !== eventId || row.deletedAt || !row.audioFileID)
      denied();
    return { url: await media.url(row.audioFileID) };
  }
  async function makeShare(userId, data) {
    const { head, event } = await target(userId, data);
    if (!event || !validId(data.requestId)) denied();
    const scope = data.scope === undefined ? 'family' : data.scope;
    if (!['family', 'link'].includes(scope)) failure('VALIDATION_ERROR', '请选择有效的分享范围');
    const request = id('shareRequest', [userId, head.id, event.id, scope, data.requestId].join(':'));
    const key = 'share_' + crypto.randomBytes(24).toString('hex');
    return store.transaction(async (tx) => {
      await verify(tx, userId, head);
      const current = await tx.get('people', head.id);
      const member = await tx.get('memberships', id('membership', head.familyId + ':' + userId));
      if (!storyOwner(member, current, userId)) failure('FORBIDDEN', '只有故事本人可以分享');
      const previous = await tx.get('receipts', request);
      if (previous) return { token: previous.token };
      await tx.set('receipts', request, { token: key, personId: head.id, userId });

      await tx.set('shares', key, {
          id: key,
          personId: head.id,
          eventId: event.id,
          scope, createdBy: userId,
          expiresAt: Date.now() + DAY * 30,
          revoked: false
        });
      return { token: key };
    });
  }
  async function resolveShare(userId, data) {
    const share = validId(data.token) && (await store.get('shares', data.token));
    if (!share || share.revoked || share.expiresAt <= Date.now()) denied();
    if (share.scope === 'link') {
      const head = await store.get('people', share.personId);
      if (!head || head.purgeRecord || head.mergedPersonId) denied();
      const family = await store.get('families', head.familyId);
      if (!family || family.mergeLock || family.mergedInto) denied();
      const issuer = await store.get('memberships', id('membership', head.familyId + ':' + share.createdBy));
      if (!storyOwner(issuer, head, share.createdBy)) denied();
      const state = await stateFor(head);
      const e = state.events.find(row => row.id === share.eventId && row.status === 'confirmed');
      if (!e) denied();
      const ids = require('./shared/services/storyLinks').storyPhotoIds(state, e);
      const urls = await Promise.all(ids.map(async assetId => {
        const asset = await store.get('assets', assetId);
        return asset && asset.personId === head.id && asset.kind === 'photo' && asset.status === 'ready' ? media.url(asset.fileID) : '';
      }));
      return { shared: { title: e.title, summary: e.summary, time: e.time, location: e.location || '',
        people: e.people || [], supplements: (e.supplements || []).map(p => ({ title: p.title, summary: p.summary })),
        photos: urls.filter(Boolean) } };
    }
    const { head } = await target(userId, share);
    return { familyId: head.familyId, personId: head.id, eventId: share.eventId };
  }
  async function shareList(userId, data) {
    const { head, eventId } = await target(userId, data);
    const rows = await store.all('shares', { createdBy: userId, personId: head.id, eventId });
    return { tokens: rows.filter((r) => !r.revoked && r.expiresAt > Date.now()).map((r) => r.id) };
  }
  async function revokeShare(userId, data) {
    return store.transaction(async (tx) => {
      const share = await tx.get('shares', data.token);
      if (!share || share.createdBy !== userId) denied();
      await tx.set('shares', share.id, { ...share, revoked: true, snapshot: null });
      return { revoked: true };
    });
  }
  async function commentNotifications(userId) {
    const rows = (await store.all('comments', { recipient: userId })).filter((r) => !r.deletedAt);
    const result = [],
      people = new Map();
    for (const row of rows) {
      if (!people.has(row.personId)) {
        try {
          const { head } = await access(userId, row.personId);
          people.set(head.id, { head, state: await stateFor(head) });
        } catch (e) {
          if (!['NOT_FOUND', 'FORBIDDEN', 'DELETE_PENDING', 'CONFLICT'].includes(e.code)) throw e;
          people.set(row.personId, null);
        }
      }
      const person = people.get(row.personId);
      if (!person) continue;
      const event = person.state.events.find((e) => e.id === row.eventId && e.status === 'confirmed');
      if (row.eventId && !event) continue;
      result.push({
        id: row.id,
        kind: 'comment',
        familyId: person.head.familyId,
        personId: row.personId,
        eventId: row.eventId,
        title: event ? event.title : '给你的祝福',
        personName: person.head.person.name,
        authorName: row.authorName, text: row.text || '', seconds: row.seconds || 0,
        dueAt: row.createdAt,
        read: !!row.readAt
      });
    }
    return result;
  }
  async function newStoryNotices(head, userId, before, after) {
    const confirmed = new Set(before.events.filter((e) => e.status === 'confirmed').map((e) => e.id));
    const added = after.events.filter((e) => e.status === 'confirmed' && !confirmed.has(e.id));
    if (!added.length) return [];
    const members = await store.all('memberships', { familyId: head.familyId });
    const audience = members
      .filter((m) => m.userId !== userId && permissionFor(m, head, m.userId) !== 'none')
      .map((m) => m.userId);
    if (!audience.length) return [];
    return added.map((e) => ({
      id: id('publication', head.id + ':' + e.id),
      familyId: head.familyId,
      personId: head.id,
      eventId: e.id,
      dueAt: Date.now(),
      audience,
      readBy: []
    }));
  }
  async function storyNotifications(userId) {
    const user = await store.get('users', userId),
      result = [];
    const people = new Map();
    for (const familyId of user.familyIds || []) {
      for (const row of await store.all('storyNotices', { familyId })) {
        if (!row.audience.includes(userId)) continue;
        if (!people.has(row.personId)) {
          try {
            const { head } = await access(userId, row.personId);
            people.set(head.id, { head, state: await stateFor(head) });
          } catch (e) {
            if (!['NOT_FOUND', 'FORBIDDEN', 'DELETE_PENDING', 'CONFLICT'].includes(e.code)) throw e;
            people.set(row.personId, null);
          }
        }
        const current = people.get(row.personId);
        if (!current || current.head.familyId !== familyId) continue;
        const event = current.state.events.find((e) => e.id === row.eventId && e.status === 'confirmed');
        if (event)
          result.push({
            id: row.id,
            kind: 'story',
            familyId,
            personId: row.personId,
            personName: current.head.person.name,
            eventId: event.id,
            title: event.title,
            dueAt: row.dueAt,
            read: row.readBy.includes(userId)
          });
      }
    }
    return result;
  }
  async function storyNoticeResolve(userId, data) {
    const row = await store.get('storyNotices', data.id);
    if (!row || !row.audience.includes(userId)) denied();
    const { head } = await target(userId, row);
    return { familyId: head.familyId, personId: head.id, eventId: row.eventId };
  }
  async function readStoryNotice(userId, item) {
    return store.transaction(async (tx) => {
      const row = await tx.get('storyNotices', item.id);
      if (row && row.audience.includes(userId) && !row.readBy.includes(userId) && row.dueAt === item.dueAt)
        await tx.set('storyNotices', row.id, { ...row, readBy: [...row.readBy, userId] });
    });
  }
  async function setAnniversary(userId, data) {
    const { head } = await access(userId, data.personId);
    if (!validId(data.requestId)) failure('VALIDATION_ERROR', '纪念日标识不正确');
    const date = String(data.date || ''),
      title = String(data.title || '').trim();
    if (!data.remove) {
      const parsed = new Date(date + 'T00:00:00Z');
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(+parsed) ||
        parsed.toISOString().slice(0, 10) !== date ||
        !title ||
        title.length > 30
      )
        failure('VALIDATION_ERROR', '请填写纪念日名称和正确日期');
    }
    return store.transaction(async (tx) => {
      const perm = await verify(tx, userId, head);
      const family = await tx.get('families', head.familyId);
      if (perm !== 'owner' && family.adminId !== userId)
        failure('FORBIDDEN', '只有档案管理人或家庭管理员可以管理纪念日');
      const key = data.remove ? data.requestId : id('anniversary', head.id + ':' + data.requestId);
      const rows = (family.anniversaries || []).filter((a) => !(a.id === key && a.personId === head.id));
      if (!data.remove) rows.push({ id: key, personId: head.id, title, date });
      await tx.set('families', head.familyId, { ...family, anniversaries: rows });
      return { ok: true };
    });
  }
  async function readComment(userId, item) {
    await store.transaction(async (tx) => {
      const row = await tx.get('comments', item.id);
      if (row && row.recipient === userId && !row.readAt)
        await tx.set('comments', row.id, { ...row, readAt: Date.now() });
    });
  }
  return {
    actions: {
      setAnniversary,
      storyNoticeResolve,
      subscribeComment,
      commentList,
      museumFeedback,
      likeStory,
      addComment,
      likeComment: changeComment,
      deleteComment: changeComment,
      commentAudio,
      makeShare,
      resolveShare,
      shareList,
      revokeShare
    },
    commentNotifications,
    readComment,
    purgeEvents,
    newStoryNotices,
    storyNotifications,
    readStoryNotice
  };
}
module.exports = { storyActions, recording };
