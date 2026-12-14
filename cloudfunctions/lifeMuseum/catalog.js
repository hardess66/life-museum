const { permissionFor } = require('./permissions');
const { loadTreeCatalog } = require('./familyTree');
const { failure } = require('./shared/services/operations');
async function catalog(store, id, userId) {
  const user = await store.get('users', userId),
    families = [];
  if (!user) failure('LOGIN_REQUIRED', '请先登录');
  for (const familyId of user.familyIds || []) {
    const member = await store.get('memberships', id('membership', familyId + ':' + userId));
    if (!member) continue;
    const family = await store.get('families', familyId);
    if (!family) continue;
    if (family.mergedInto) continue;
    if (family.mergeLock) {
      families.push({
        id: family.id,
        name: family.name,
        role: member.role,
        people: [],
        relations: [],
        edges: []
      });
      continue;
    }
    const [identities, familyHeads] = await Promise.all([
      store.all('memberships', { familyId }),
      store.all('people', { familyId })
    ]);
    const claimByPerson = new Map(identities.filter((m) => m.personId).map((m) => [m.personId, m.userId]));
    const people = [];
    const heads = new Map(familyHeads.map((head) => [head.id, head]));
    for (const personId of family.personIds) {
      const head = heads.get(personId);
      if (head) {
        const permission = permissionFor(member, head, userId),
          identity = head.claimedBy || claimByPerson.get(head.id);
        people.push({
          id: head.id,
          name: head.person.name,
          gender: head.person.gender || '',
          deceased: !!head.person.deceased,
          permission,
          claimed: !!identity,
          isSelf: identity === userId,
          canInvite: !identity && !head.person.deceased && member.role === 'owner',
          ownRecordIds:
            permission === 'contribute'
              ? Object.keys(head.recordAuthors || {}).filter((k) => head.recordAuthors[k] === userId)
              : [],
          ...(permission !== 'none'
            ? {
                birthYear: head.person.birthYear,
                person: head.person,
                nodeCount: head.nodeCount,
                revision: head.revision
              }
            : {})
        });
      }
    }
    families.push({
      id: family.id,
      name: family.name,
      role: member.role,
      people,
      anniversaries: (family.anniversaries || []).filter((a) =>
        people.some((p) => p.id === a.personId && p.permission !== 'none')
      ),
      ...(await loadTreeCatalog(store, family, people)),
      relations: family.relations || []
    });
  }
  return {
    user: {
      id: userId,
      openid: user.openid,
      nickname: user.nickname || '',
      phoneVerified: !!user.phoneVerifiedAt,
      registeredAt: user.registeredAt || null
    },
    families
  };
}
module.exports = { catalog };
