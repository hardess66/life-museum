const { treeCatalog, connectRelative } = require('./familyTree');
const crypto = require('node:crypto');
const { permissionFor } = require('./permissions');
const { initial } = require('./shared/services/repository');
const { applyOperation, failure } = require('./shared/services/operations');
function createCollaboration(store, media, id, validId, catalog, audit) {
  const memberKey = (familyId, userId) => id('membership', familyId + ':' + userId);
  async function membership(userId, familyId, tx = store) {
    const member = await tx.get('memberships', memberKey(familyId, userId));
    const family = await tx.get('families', familyId);
    if (!family || family.mergeLock || family.mergedInto) failure('CONFLICT', '家庭正在变更，请重新选择');
    if (!member) failure('FORBIDDEN', '你尚未加入这个家族');
    return member;
  }
  async function claimant(head, tx) {
    if (!head) return null;
    if (head.claimedBy) return head.claimedBy;
    const old = head.ownerId && await tx.get('memberships', memberKey(head.familyId, head.ownerId));
    return old && old.personId === head.id ? old.userId : null;
  }
  async function createInvite(userId, data) {
    if (!validId(data.familyId) || !validId(data.target) || (data.claimPersonId && data.claimPersonId !== data.target)) failure('VALIDATION_ERROR', '请选择关联家人');
    const label = String(data.label || '').trim();
    if ((!data.claimPersonId && !label) || label.length > 20) failure('VALIDATION_ERROR', '请选择或填写关系');
    const secret = crypto.randomBytes(24).toString('hex'), digest = id('invite', secret), expiresAt = Date.now() + 7 * 86400000;
    const family = await store.transaction(async tx => {
      const member = await membership(userId, data.familyId, tx);
      const head = data.claimPersonId && await tx.get('people', data.claimPersonId);
      if (member.role !== 'owner') failure('FORBIDDEN', '没有邀请权限');
      if (data.claimPersonId && (!head || head.familyId !== data.familyId || await claimant(head, tx))) failure('VALIDATION_ERROR', '人物已认领或不存在');
      if (data.claimPersonId && head && head.person && head.person.deceased) failure('VALIDATION_ERROR', '已故亲人档案已切换为追思纪念模式，无需邀请认领');
      const family = await tx.get('families', data.familyId);
      if (family && (family.mergeLock || family.mergedInto)) failure('CONFLICT', '家庭正在变更，请刷新后重试');
      if (!family || !family.personIds.includes(data.target)) failure('VALIDATION_ERROR', '请选择当前家族的人物');
      const invites = (family.invites || []).filter(i => i.expiresAt > Date.now() && !i.usedBy && !i.revoked);
      if (invites.length >= 20) failure('VALIDATION_ERROR', '待使用邀请较多，请先撤销旧邀请');
      invites.push({ id: digest, inviterId: userId, target: data.target, claimPersonId: data.claimPersonId || null, label, expiresAt });
      await tx.set('families', family.id, { ...family, invites }); return family;
    });
    const token = family.id + '.' + secret;
    return { token, expiresAt, id: digest, familyName: family.name, path: '/pages/invite/index?token=' + token };
  }
  async function readInvite(data, tx = store) {
    const token = String(data.token || ''), parts = token.split('.');
    if (parts.length !== 2 || !validId(parts[0]) || !/^[a-f0-9]{48}$/.test(parts[1])) failure('VALIDATION_ERROR', '邀请链接不正确');
    const origin = await tx.get('families', parts[0]);
    const family = origin && origin.mergedInto ? await tx.get('families', origin.mergedInto) : origin;
    if (family && family.mergeLock) failure('CONFLICT', '家庭正在合并，请稍后重试');
    const invite = family && (family.invites || []).find(i => i.id === id('invite', parts[1]));
    if (!invite || invite.revoked || invite.expiresAt <= Date.now()) failure('NOT_FOUND', '邀请已失效，请家人重新邀请');
    return { family, invite };
  }
  async function previewInvite(userId, data) {
    const { family, invite } = await readInvite(data);
    if (invite.usedBy && invite.usedBy !== userId) failure('NOT_FOUND', '邀请已被使用，请家人重新邀请');
    const target = await store.get('people', invite.target);
    const joined = await store.get('memberships', memberKey(family.id, userId));
    const request = await store.get('joinRequests', id('join', invite.id + ':' + userId));
    return { familyId: family.id, familyName: family.name, targetName: target ? target.person.name : '', label: invite.label, claimPersonId: invite.claimPersonId || null, expiresAt: invite.expiresAt, joined: !!joined, claimed: !!(joined && joined.personId), requestStatus: (request || (family.joinRequests || []).find(r => r.id === id('join', invite.id + ':' + userId)) || {}).status || '' };
  }
  async function acceptInvite(userId, data) {
    const result = await store.transaction(async tx => {
      const { family, invite } = await readInvite(data, tx);
      if (invite.usedBy && invite.usedBy !== userId) failure('NOT_FOUND', '邀请已被使用');
      const user = await tx.get('users', userId); if (!user) failure('LOGIN_REQUIRED', '请先微信登录');
      const existing = await tx.get('memberships', memberKey(family.id, userId));
      if (existing && (existing.personId || !invite.claimPersonId)) return { familyId: family.id, personId: existing.personId || null };
      const requestId = id('join', invite.id + ':' + userId);
      const requests = family.joinRequests || [], old = await tx.get('joinRequests', requestId) || requests.find(r => r.id === requestId);
      if (old) { if (old.status === 'rejected') failure('FORBIDDEN', '申请未通过，请联系邀请人'); return { familyId: family.id, pending: old.status === 'pending' }; }
      const head = invite.claimPersonId && await tx.get('people', invite.claimPersonId);
      const name = String(head ? head.person.name : data.name || '').trim(); if (!name || name.length > 30) failure('VALIDATION_ERROR', '请填写姓名');
      await tx.set('joinRequests', requestId, { id: requestId, familyId: family.id, type: 'invite', inviteId: invite.id, userId, name, status: 'pending', createdAt: Date.now() });
      return { familyId: family.id, pending: true };
    });
    return { ...result, ...(await catalog(userId)) };
  }
  async function reviewJoin(userId, data) {
    await store.transaction(async tx => {
      const family = await tx.get('families', data.familyId);
      if (!family) failure('NOT_FOUND', '家族不存在');
      if (family.mergeLock || family.mergedInto) failure('CONFLICT', '家庭正在变更，请刷新后重试');
      const saved = await tx.get('joinRequests', data.id);
      const request = saved && saved.familyId === family.id ? saved : (family.joinRequests || []).find(r => r.id === data.id);
      const invite = request && (family.invites || []).find(i => i.id === request.inviteId);
      const actor = await membership(userId, family.id, tx);
      if (!invite || invite.inviterId !== userId) failure('FORBIDDEN', '请由邀请人确认身份');
      const head = invite.claimPersonId && await tx.get('people', invite.claimPersonId);
      if (actor.role !== 'owner' && !(head && permissionFor(actor, head, userId) === 'owner')) failure('FORBIDDEN', '邀请权限已变更');
      if (request.status !== 'pending') return;
      if (data.approve !== true) { request.status = 'rejected'; await tx.set('joinRequests', request.id, { ...request, type: 'invite', familyId: family.id }); if (!saved) await tx.set('families', family.id, family); return; }
      if (invite.revoked || invite.expiresAt <= Date.now() || invite.usedBy) failure('NOT_FOUND', '邀请已失效');
      const targetId = request.userId, user = await tx.get('users', targetId);
      if (!user || (user.familyIds || []).length >= 100) failure('VALIDATION_ERROR', '账号不可用或容量已满');
      const existing = await tx.get('memberships', memberKey(family.id, targetId));
      if (existing && existing.personId) failure('VALIDATION_ERROR', '该成员已绑定其他人物');
      let personId;
      if (invite.claimPersonId) {
        if (!head || head.familyId !== family.id || await claimant(head, tx)) failure('VALIDATION_ERROR', '人物已被认领');
        personId = head.id;
        // 身份认领不转移既有记忆的所有权。
        await tx.set('people', head.id, { ...head, claimedBy: targetId });
      } else {
        if (family.personIds.length >= 1000) failure('VALIDATION_ERROR', '家族容量已满');
        personId = id('person', family.id + ':member:' + targetId);
        const person = applyOperation(initial(), { id: 'joined_profile', method: 'savePerson', args: [{ name: request.name, birthYear: '', bio: '' }] }).state.person; person.id = personId;
        await tx.set('people', personId, { id: personId, familyId: family.id, ownerId: targetId, claimedBy: targetId, person, revision: 0, chunks: [], nodeCount: 0, updatedAt: Date.now() });
        family.personIds.push(personId);
        Object.assign(family, treeCatalog(family));
        const tree = JSON.parse(JSON.stringify(treeCatalog(family)));
        try {
          connectRelative(tree, personId, invite.target, invite.label);
          Object.assign(family, tree);
        } catch (e) {
          if (e.code !== 'VALIDATION_ERROR') throw e;
          family.otherRelations.push({ id: id('relation', [personId, invite.target].sort().join(':')), source: personId, target: invite.target, label: invite.label });
        }
      }
      await tx.set('memberships', memberKey(family.id, targetId), { ...existing, familyId: family.id, userId: targetId, personId, role: existing && existing.role || 'member', grants: { ...existing && existing.grants, ...(head && permissionFor(actor, head, userId) === 'owner' ? { [head.id]: 'contribute' } : {}) }, joinedAt: existing && existing.joinedAt || Date.now() });
      invite.usedBy = targetId; request.status = 'approved';
      await tx.set('joinRequests', request.id, { ...request, familyId: family.id, type: 'invite', personId });
      for (const r of family.joinRequests || []) if (r.inviteId === invite.id && r.status === 'pending') r.status = 'rejected';
      await tx.set('families', family.id, family);
      await tx.set('users', targetId, { ...user, nickname: user.nickname || request.name, familyIds: [...new Set([...(user.familyIds || []), family.id])] });
    }); return { saved: true };
  }
  async function transferOwnership(userId, data) {
    await store.transaction(async tx => {
      const head = await tx.get('people', data.personId); if (!head) failure('NOT_FOUND', '人物不存在');
      const actor = await membership(userId, head.familyId, tx);
      if (permissionFor(actor, head, userId) !== 'owner' || data.userId === userId) failure('FORBIDDEN', '只有档案所有者可以移交');
      await membership(data.userId, head.familyId, tx);
      if (head.purgeRecord) failure('DELETE_PENDING', '请等待删除完成');
      const grants = { ...(actor.grants || {}) }; delete grants[head.id];
      await tx.set('memberships', memberKey(head.familyId, userId), { ...actor, grants });
      await tx.set('people', head.id, { ...head, ownerId: data.userId, reminderEpoch: (head.reminderEpoch || 0) + 1 });
      if (audit) {
        await audit.record(tx, {
          familyId: head.familyId,
          personId: head.id,
          scope: 'archive',
          actorId: userId,
          action: 'archive_ownership_transferred',
          summary: '移交了「' + head.person.name + '」的档案管理权'
        });
      }
    }); return { saved: true };
  }
  async function collaborators(userId, data) {
    const member = await membership(userId, data.familyId), family = await store.get('families', data.familyId);
    const members = await store.all('memberships', { familyId: data.familyId });
    const people = [];
    for (const personId of family.personIds) { const head = await store.get('people', personId); if (permissionFor(member, head, userId) === 'owner') people.push({ id: personId, name: head.person.name }); }
    const users = [];
    for (const m of members) { const u = await store.get('users', m.userId); users.push({ userId: m.userId, name: u && u.nickname || '家族成员', role: m.role, self: m.userId === userId, grants: Object.fromEntries(people.map(p => [p.id, (m.grants || {})[p.id] === 'edit' ? 'contribute' : (m.grants || {})[p.id] || 'none'])) }); }
    const requests = await store.all('joinRequests', { familyId: family.id, type: 'invite', status: 'pending' });
    return { users, people, canInvite: member.role === 'owner', requests: [...requests, ...(family.joinRequests || []).filter(old => !requests.some(r => r.id === old.id))].filter(r => r.status === 'pending' && (family.invites || []).some(i => i.id === r.inviteId && i.inviterId === userId && !i.revoked && !i.usedBy && i.expiresAt > Date.now())).map(r => ({ id: r.id, name: r.name, personId: ((family.invites || []).find(i => i.id === r.inviteId) || {}).claimPersonId || null })), invites: (family.invites || []).filter(i => i.inviterId === userId && !i.usedBy && !i.revoked && i.expiresAt > Date.now()).map(i => ({ id: i.id, label: i.label, expiresAt: i.expiresAt })) };
  }
  async function setPermission(userId, data) {
    if (!['none', 'view', 'contribute'].includes(data.permission) || data.userId === userId) failure('VALIDATION_ERROR', '请选择其他家人及权限');
    await store.transaction(async tx => {
      const head = await tx.get('people', data.personId);
      if (!head) failure('NOT_FOUND', '人物不存在');
      const actor = await membership(userId, head.familyId, tx);
      if (permissionFor(actor, head, userId) !== 'owner') failure('FORBIDDEN', '只有档案所有者可以授权');
      const target = await membership(data.userId, head.familyId, tx);
      const grants = { ...(target.grants || {}) }; if (data.permission === 'none') delete grants[head.id]; else grants[head.id] = data.permission;
      const grantVersions = { ...(target.grantVersions || {}), [head.id]: ((target.grantVersions || {})[head.id] || 0) + 1 };
      await tx.set('memberships', memberKey(head.familyId, data.userId), { ...target, grants, grantVersions });
      if (audit) {
        const permLabel = { none: '不可访问', view: '可查看', contribute: '可贡献' }[data.permission] || data.permission;
        await audit.record(tx, {
          familyId: head.familyId,
          personId: head.id,
          scope: 'archive',
          actorId: userId,
          action: 'archive_permission_changed',
          summary: '将「' + head.person.name + '」的档案权限调整为：' + permLabel
        });
      }
    }); return { saved: true };
  }
  async function revokeInvite(userId, data) {
    await store.transaction(async tx => { const member = await membership(userId, data.familyId, tx);  const family = await tx.get('families', data.familyId); await tx.set('families', family.id, { ...family, invites: (family.invites || []).map(i => i.id === data.id && (i.inviterId === userId || member.role === 'owner') ? { ...i, revoked: true } : i) }); }); return { saved: true };
  }
  async function inviteLink(userId, data) {
    const { family, invite } = await readInvite(data); const member = await membership(userId, family.id);
    if (invite.inviterId !== userId || invite.usedBy) failure('FORBIDDEN', '不能生成这个邀请的链接');
    return { url: await media.inviteLink(data.token, Math.floor(invite.expiresAt / 1000), data.envVersion) };
  }
  return { reviewJoin, transferOwnership, createInvite, previewInvite, acceptInvite, collaborators, setPermission, revokeInvite, inviteLink };
}
module.exports = { createCollaboration };
