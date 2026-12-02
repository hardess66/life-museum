const test = require('node:test');
const assert = require('node:assert/strict');
const { createGovernance, DAY } = require('../cloudfunctions/lifeMuseum/familyGovernance');
const { createMerges } = require('../cloudfunctions/lifeMuseum/familyMerges');
const { permissionFor } = require('../cloudfunctions/lifeMuseum/permissions');
function setup() {
  let docs = new Map();
  const id = (prefix, s) => prefix + '_' + s;
  function adapter(map) {
    return {
      async get(c, k) {
        return structuredClone(map.get(c + '/' + k) || null);
      },
      async set(c, k, v) {
        map.set(c + '/' + k, structuredClone(v));
      },
      async remove(c, k) {
        map.delete(c + '/' + k);
      },
      async all(c, w) {
        return [...map]
          .filter(([k, v]) => k.startsWith(c + '/') && Object.entries(w).every(([f, x]) => v[f] === x))
          .map(([k, v]) => ({ ...structuredClone(v), _key: k.slice(c.length + 1) }));
      }
    };
  }
  const store = {
    ...adapter(docs),
    async transaction(fn) {
      const copy = new Map(docs);
      const result = await fn(adapter(copy));
      docs.clear();
      for (const [k, v] of copy) docs.set(k, v);
      return result;
    }
  };
  const g = createGovernance({ store, id }),
    a = g.actions;
  for (const [f, u] of [
    ['a', 'alice'],
    ['b', 'bob']
  ]) {
    store.set('users', u, { id: u, nickname: u, familyIds: [f], lastLoginAt: Date.now() - 70 * DAY });
    store.set('families', f, { id: f, name: f, adminId: u, personIds: [f + 'p'] });
    store.set('memberships', g.memberKey(f, u), { familyId: f, userId: u, role: 'owner' });
    store.set('people', f + 'p', {
      id: f + 'p',
      familyId: f,
      person: { name: '相同姓名', birthYear: 1950 },
      ownerId: u,
      chunks: [],
      revision: 0,
      nodeCount: 0
    });
  }
  store.set('users', 'c', { id: 'c', nickname: 'c', familyIds: [] });
  const stateFor = async (h) =>
    h.chunks.length
      ? await store.get('chunks', h.chunks[0])
      : { person: { id: h.id }, records: [{ id: 'r' + h.id, personId: h.id }], batches: [], events: [] };
  const writeChunks = async (p, s) => {
    const k = p + JSON.stringify(s);
    await store.set('chunks', k, s);
    return [k];
  };
  return { store, a, g, m: createMerges({ store, id, governance: g, stateFor, writeChunks }), stateFor };
}
test('expired successors and objections use the same single-admin transition', async () => {
  const { a, g, store } = setup();
  await store.set('memberships', g.memberKey('a', 'c'), { familyId: 'a', userId: 'c', role: 'member' });
  await store.set('people', 'cp', { familyId: 'a', id: 'cp', ownerId: 'c' });
  await a.manageAdmin('c', { familyId: 'a', mode: 'succeed', personId: 'cp' });
  await a.manageAdmin('alice', { familyId: 'a', mode: 'cancel' });
  assert.equal((await store.get('families', 'a')).handover, null);
  await a.manageAdmin('c', { familyId: 'a', mode: 'succeed', personId: 'cp' });
  const f = await store.get('families', 'a');
  f.handover.expiresAt = Date.now() - 1;
  await store.set('families', 'a', f);
  await g.settle('a');
  await g.settle('a');
  assert.equal((await store.get('families', 'a')).adminId, 'c');
  assert.equal((await store.all('memberships', { familyId: 'a', role: 'owner' })).length, 1);
});
test('claim invitation requires no name input and approval keeps the original archive owner', async () => {
  const { g, store } = setup();
  const id = (p, s) => p + '_' + s;
  const api = require('../cloudfunctions/lifeMuseum/collaboration').createCollaboration(
    store,
    {},
    id,
    (x) => !!x,
    async () => ({ families: [] })
  );
  const { token } = await api.createInvite('alice', { familyId: 'a', target: 'ap', claimPersonId: 'ap' });
  const pending = await api.acceptInvite('c', { token });
  assert.equal(pending.pending, true);
  const r = (await store.all('joinRequests', { familyId: 'a', type: 'invite' }))[0];
  assert.equal(r.name, '相同姓名');
  await api.reviewJoin('alice', { familyId: 'a', id: r.id, approve: true });
  assert.equal((await api.previewInvite('c', { token })).requestStatus, 'approved');
  assert.equal((await store.get('people', 'ap')).ownerId, 'alice');
  assert.equal((await store.get('memberships', g.memberKey('a', 'c'))).grants.ap, 'contribute');
});
test('family code has no membership effect until reviewed; identity does not grant archive ownership', async () => {
  const { a, store, g } = setup();
  const { code } = await a.changeCode('alice', { familyId: 'a' });
  await a.requestJoin('c', { code, name: '女儿', relation: '王建国的女儿' });
  assert.equal(await store.get('memberships', g.memberKey('a', 'c')), null);
  const [r] = (await a.familyManagement('alice', { familyId: 'a' })).requests;
  await assert.rejects(a.reviewApplication('bob', { familyId: 'a', id: r.id, approve: true }), {
    code: 'FORBIDDEN'
  });
  await a.reviewApplication('alice', { familyId: 'a', id: r.id, approve: true, personId: 'ap' });
  assert.equal((await a.myJoinStatus('c')).requests[0].status, 'approved');
  const member = await store.get('memberships', g.memberKey('a', 'c'));
  assert.equal(permissionFor(member, await store.get('people', 'ap'), 'c'), 'contribute');
  await a.changeCode('alice', { familyId: 'a', close: true });
  await assert.rejects(a.requestJoin('bob', { code, name: 'Bob', relation: '亲属' }), { code: 'NOT_FOUND' });
});
test('explicit acceptance changes one admin and preserves legacy archive ownership', async () => {
  const { a, store, g } = setup();
  await store.set('memberships', g.memberKey('a', 'c'), { familyId: 'a', userId: 'c', role: 'member' });
  await a.manageAdmin('alice', { familyId: 'a', mode: 'offer', userId: 'c' });
  assert.equal((await store.get('families', 'a')).adminId, 'alice');
  await a.manageAdmin('c', { familyId: 'a', mode: 'accept' });
  assert.equal((await store.get('families', 'a')).adminId, 'c');
  assert.equal(
    permissionFor(await store.get('memberships', g.memberKey('a', 'c')), { id: 'legacy' }, 'c'),
    'none'
  );
  assert.equal(
    permissionFor(await store.get('memberships', g.memberKey('a', 'alice')), { id: 'legacy' }, 'alice'),
    'owner'
  );
});
test('resumable person pairing preserves both stories, keeps one admin and reverses membership', async () => {
  const { a, g, m, store, stateFor } = setup();
  const { code } = await a.changeCode('bob', { familyId: 'b' }),
    { id } = await m.startMerge('alice', { familyId: 'a', code });
  await assert.rejects(m.respondMerge('alice', { id, approve: true, adminId: 'alice' }), {
    code: 'FORBIDDEN'
  });
  await m.respondMerge('bob', { id, approve: true, adminId: 'bob' });
  const detail = await m.mergeDetail('alice', { id });
  assert.equal(detail.right[0].recommended, 'ap');
  await m.confirmMerge('alice', { id, pairs: [{ a: 'ap', b: 'bp' }] });
  while ((await m.advanceMerge('alice', { id })).status === 'migrating') {}
  assert.equal((await store.get('families', 'a')).adminId, 'bob');
  assert.equal((await store.get('families', 'b')).mergedInto, 'a');
  assert.deepEqual(
    (await stateFor(await store.get('people', 'ap'))).records.map((r) => r.id),
    ['rap', 'rbp']
  );
  assert.equal(
    permissionFor(
      await store.get('memberships', g.memberKey('a', 'bob')),
      await store.get('people', 'ap'),
      'bob'
    ),
    'contribute'
  );
  const mergedHead = await store.get('people', 'ap');
  const edited = await stateFor(mergedHead);
  edited.records.find((r) => r.id === 'rbp').currentText = '合并以后补记';
  edited.events.push({ id: 'b-event', recordId: 'rbp', personId: 'ap', status: 'confirmed' });
  edited.records.push({ id: 'new-a', personId: 'ap', currentText: '全新的故事' });
  await store.set('chunks', 'edited', edited);
  await store.set('people', 'ap', { ...mergedHead, chunks: ['edited'], revision: mergedHead.revision + 1 });
  await store.set('comments', 'new-comment', {
    id: 'new-comment',
    eventId: 'b-event',
    personId: 'ap',
    familyId: 'a'
  });
  await m.revertMerge('bob', { id });
  while ((await m.advanceMerge('bob', { id })).status === 'reverting') {}
  assert.equal((await store.get('families', 'a')).adminId, 'alice');
  assert.deepEqual((await store.get('users', 'bob')).familyIds, ['b']);
  assert.equal((await store.get('families', 'b')).mergedInto, undefined);
  const restoredB = await store.get('people', 'bp'),
    restoredA = await store.get('people', 'ap');
  assert.equal(restoredB.mergedPersonId, undefined);
  assert.deepEqual(
    (await stateFor(restoredA)).records.map((r) => r.id),
    ['rap', 'new-a']
  );
  assert.equal((await stateFor(restoredB)).records[0].currentText, '合并以后补记');
  assert.deepEqual(
    (await stateFor(restoredB)).events.map((e) => e.id),
    ['b-event']
  );
  assert.equal((await store.get('comments', 'new-comment')).personId, 'bp');
  assert.ok(restoredA.revision > mergedHead.revision + 1);
});
