const crypto = require('node:crypto');
const { failure } = require('./shared/services/operations');
const { permissionFor } = require('./permissions');

function createAuditLog({ store, id }) {
  const memberKey = (familyId, userId) => id('membership', familyId + ':' + userId);

  async function record(tx, { familyId, personId = '', scope = 'family', actorId, action, summary, targetId = '' }) {
    if (!familyId || !actorId || !summary) return null;
    let actorName = '家人';
    try {
      const user = await tx.get('users', actorId);
      if (user && user.nickname) actorName = user.nickname;
    } catch (ignored) {}
    const now = Date.now();
    const key = id('audit', familyId + ':' + scope + ':' + now + ':' + crypto.randomBytes(6).toString('hex'));
    const entry = {
      id: key,
      familyId,
      personId: personId || '',
      scope: scope === 'archive' ? 'archive' : 'family',
      actorId,
      actorName,
      action: String(action || '').slice(0, 40),
      summary: String(summary || '').slice(0, 160),
      targetId: String(targetId || '').slice(0, 100),
      createdAt: now
    };
    await tx.set('auditLogs', key, entry);
    return entry;
  }

  async function recordSafe(payload) {
    try {
      return await record(store, payload);
    } catch (ignored) {
      return null;
    }
  }

  async function listAuditLogs(userId, data) {
    const scope = data.scope === 'archive' ? 'archive' : 'family';
    const limit = Math.min(100, Math.max(1, Number(data.limit) || 50));
    if (scope === 'archive') {
      const head = data.personId && (await store.get('people', data.personId));
      if (!head || head.mergedPersonId) failure('NOT_FOUND', '人物档案不存在');
      const member = await store.get('memberships', memberKey(head.familyId, userId));
      const perm = permissionFor(member, head, userId);
      if (perm !== 'owner' && head.claimedBy !== userId) {
        failure('FORBIDDEN', '只有档案管理人或本人可查看档案操作记录');
      }
      const rows = await store.all('auditLogs', { familyId: head.familyId, personId: head.id });
      return {
        logs: rows
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, limit)
          .map(({ id: logId, scope: s, actorName, action, summary, createdAt }) => ({
            id: logId,
            scope: s,
            actorName,
            action,
            summary,
            createdAt
          }))
      };
    }

    const family = data.familyId && (await store.get('families', data.familyId));
    if (!family || family.mergedInto) failure('NOT_FOUND', '家庭不存在');
    const member = await store.get('memberships', memberKey(family.id, userId));
    if (!member) failure('FORBIDDEN', '你尚未加入这个家庭');
    const rows = await store.all('auditLogs', { familyId: family.id, scope: 'family' });
    return {
      logs: rows
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, limit)
        .map(({ id: logId, scope: s, actorName, action, summary, createdAt }) => ({
          id: logId,
          scope: s,
          actorName,
          action,
          summary,
          createdAt
        }))
    };
  }

  return { record, recordSafe, actions: { auditLogs: listAuditLogs } };
}

module.exports = { createAuditLog };
