const { failure } = require('./shared/services/operations');
const { permissionFor } = require('./permissions');
const { shuffled, recommendations } = require('./shared/services/promptCorpus');
function createOpening({ store, access, stateFor, commentNotifications, id, validId }) {
  async function askOpening(userId, data) {
    const { head } = await access(userId, data.personId);
    const text = String(data.text || '').trim();
    if (!text || text.length > 180 || !validId(data.requestId))
      failure('VALIDATION_ERROR', '问题请填写 1–180 字');
    const key = id('question', [head.id, userId, data.requestId].join(':'));
    await store.transaction(async (tx) => {
      const family = await tx.get('families', head.familyId);
      const current = await tx.get('people', head.id);
      const member = await tx.get('memberships', id('membership', head.familyId + ':' + userId));
      if (
        !family ||
        family.mergedInto ||
        family.mergeLock ||
        !current ||
        current.familyId !== head.familyId ||
        current.mergedPersonId
      )
        failure('CONFLICT', '家庭资料有更新，请重新打开博物馆');
      if (permissionFor(member, current, userId) === 'none') failure('FORBIDDEN', '查看权限已变化');
      if (await tx.get('prompts', key)) return;
      const user = await tx.get('users', userId);
      await tx.set('prompts', key, {
        id: key,
        personId: head.id,
        kind: 'question',
        pending: true,
        text,
        authorName: user.nickname || '家人',
        createdAt: Date.now()
      });
    });
    return {};
  }
  async function openingQuestions(userId, data) {
    const { head, member } = await access(userId, data.personId);
    const [state, family, heads, comments] = await Promise.all([
      stateFor(head), store.get('families', head.familyId), store.all('people', { familyId: head.familyId }), commentNotifications(userId)
    ]);
    const membership = await store.get('memberships', id('membership', head.familyId + ':' + userId));
    const people = heads.filter(p => !p.mergedPersonId && permissionFor(membership, p, userId) !== 'none').map(p => p.person);
    const owned = Object.keys(head.recordAuthors || {}).filter(key => head.recordAuthors[key] === userId);
    const records = state.records.filter(r => (member.permission === 'owner' ||
      (member.permission === 'contribute' && owned.includes(r.id))) &&
      !state.batches.some(b => b.recordId === r.id && b.confirmedAt));
    return { questions: recommendations({ records, person: state.person || head.person, people, anniversaries: family.anniversaries, comments, personId: head.id, pool: shuffled() }) };
  }
  return { askOpening, openingQuestions };
}
module.exports = { createOpening };
