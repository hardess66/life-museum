const test = require('node:test');
const assert = require('node:assert/strict');
const {
  connectRelative,
  treeCatalog,
  replacePlaceholder
} = require('../cloudfunctions/lifeMuseum/familyTree');
const { graph } = require('../miniprogram/services/relationshipGraph');
const { initial } = require('../miniprogram/services/repository');
const { applyOperation } = require('../miniprogram/services/operations');

test('old grandparent links migrate through the same missing parent and custom labels survive', () => {
  const family = {
    relations: [
      { id: 'a', source: 'grandpa', target: 'me', label: '爷爷' },
      { id: 'b', source: 'grandma', target: 'me', label: '奶奶' },
      { id: 'c', source: 'friend', target: 'me', label: '世交' },
      { id: 'd', source: 'grandpa', target: 'grandma', label: '丈夫' }
    ]
  };
  const people = ['me', 'grandpa', 'grandma', 'friend', 'dad'].map((id) => ({
    id,
    name: id,
    isSelf: id === 'me'
  }));
  const tree = treeCatalog(family);
  assert.deepEqual(tree, treeCatalog(family));
  assert.equal(tree.treePlaceholders.length, 1);
  assert.deepEqual(tree.otherRelations, [family.relations[2]]);
  const picture = graph({ ...family, ...tree, people });
  assert.equal(picture.groups.length, 3);
  assert.equal(picture.kinship('grandpa'), '爷爷');
  assert.equal(picture.kinship('grandma'), '奶奶');
  assert.equal(picture.labels.filter((l) => l.text === '夫妻').length, 1);
  replacePlaceholder(tree, tree.treePlaceholders[0].id, 'dad');
  assert.equal(tree.treePlaceholders.length, 0);
  assert.equal(tree.edges.filter((e) => e.type === 'parent' && e.target === 'dad').length, 2);
  assert.equal(family.relations.length, 4);
});

test('siblings keep their shared parent when the unknown parent is filled', () => {
  const f = {};
  connectRelative(f, 'sister', 'me', '姐姐');
  assert.equal(f.treePlaceholders.length, 1);
  connectRelative(f, 'dad', 'me', '父亲');
  assert.equal(f.treePlaceholders.length, 0);
  assert.deepEqual(f.edges.map((e) => [e.source, e.target]).sort(), [
    ['dad', 'me'],
    ['dad', 'sister']
  ]);
  assert.throws(() => connectRelative(f, 'me', 'dad', '父亲'), { code: 'VALIDATION_ERROR' });
  connectRelative(f, 'mum', 'me', '母亲', { kind: 'adoptive' });
  assert.equal(f.edges.find((e) => e.source === 'mum').kind, 'adoptive');
});

test('validates full birth dates and preserves details when old clients edit the same birth year', () => {
  const profile = (state, data) =>
    applyOperation(state, { id: 'profile_test', method: 'savePerson', args: [{ name: '家人', ...data }] })
      .state;
  const state = profile(initial(), { birthDate: '1960-02-29', gender: 'female', deceased: true });
  assert.equal(state.person.birthYear, 1960);
  const saved = profile(state, { birthYear: '1960' });
  assert.equal(saved.person.gender, 'female');
  assert.equal(saved.person.deceased, true);
  assert.equal(saved.person.birthDate, '1960-02-29');
  assert.throws(() => profile(state, { birthDate: '1961-02-29' }), { code: 'VALIDATION_ERROR' });
});

test('an archive owner cannot create or rewire people after family administration transfers', async () => {
  const { createService, id } = require('../cloudfunctions/lifeMuseum/service');
  const ctx = { APPID: 'app', OPENID: 'oldAdmin' },
    userId = id('user', 'app:oldAdmin');
  const family = { id: 'family_test', adminId: 'new_admin', personIds: ['parent_01', 'child_001'] };
  const docs = new Map([
    ['users/' + userId, { id: userId, phoneVerifiedAt: 1, familyIds: [family.id] }],
    ['families/' + family.id, family],
    [
      'memberships/' + id('membership', family.id + ':' + userId),
      { userId, role: 'member', ownsLegacyArchives: true }
    ]
  ]);
  const store = { get: async (name, key) => docs.get(name + '/' + key), transaction: (fn) => fn(store) };
  const service = createService(store, {}, {});
  await assert.rejects(
    service.handle(ctx, {
      action: 'createPerson',
      familyId: family.id,
      person: { name: '家人' },
      requestId: 'test_create'
    }),
    { code: 'FORBIDDEN' }
  );
  await assert.rejects(
    service.handle(ctx, {
      action: 'setRelation',
      familyId: family.id,
      source: 'parent_01',
      target: 'child_001',
      label: '父亲'
    }),
    { code: 'FORBIDDEN' }
  );
});

test('legacy families persist the converted edges once and retain the original relation records', async () => {
  const { loadTreeCatalog } = require('../cloudfunctions/lifeMuseum/familyTree');
  let family = { id: 'f', relations: [{ source: 'a', target: 'b', label: '父亲' }] },
    writes = 0;
  const store = {
    transaction: (fn) => fn(store),
    get: async () => family,
    set: async (_, __, v) => {
      family = v;
      writes++;
    }
  };
  const tree = await loadTreeCatalog(store, family, []);
  assert.equal(tree.edges[0].source, 'a');
  assert.equal(family.relations.length, 1);
  await loadTreeCatalog(store, family, []);
  assert.equal(writes, 1);
});

test('旧目录的五条关系合并成四个人的三代族谱', () => {
  const people = ['child', 'parent', 'mother', 'grandmother'].map((id, i) => ({
    id,
    name: id,
    isSelf: i === 0
  }));
  const relations = [
    ['child', '儿子', 'parent'],
    ['parent', '夫妻', 'mother'],
    ['child', '儿子', 'mother'],
    ['grandmother', '外婆', 'child'],
    ['grandmother', '母亲', 'mother']
  ].map(([source, label, target], i) => ({ id: 'r' + i, source, label, target }));
  const legacy = { people, relations };
  const migrated = treeCatalog(legacy, people);
  assert.equal(migrated.treePlaceholders.length, 0);
  assert.equal(migrated.edges.length, 4);
  assert.equal(migrated.otherRelations.length, 0);
  for (const f of [legacy, { ...legacy, ...migrated }]) {
    const g = graph(f);
    assert.equal(g.groups.length, 3);
    assert.equal(g.nodes.length, 4);
    assert.deepEqual(g.labels.map((l) => l.text).sort(), ['夫妻', '母女', '儿子'].sort());
    const { x: motherX } = g.byId.get('mother');
    assert.equal(motherX, g.byId.get('grandmother').x);
    assert.equal(g.byId.get('child').x, (motherX + g.byId.get('parent').x) / 2);
    assert.equal(g.kinship('grandmother'), '外婆');
    assert.equal(g.kinship('mother'), '母亲');
    assert.ok(g.lines.length >= 4);
  }
});

test('单独建档的家人可点击关联，不参与代数计算', () => {
  const g = graph({
    people: [
      { id: 'a', name: '甲' },
      { id: 'b', name: '乙' }
    ],
    relations: []
  });
  assert.equal(g.groups.length, 0);
  assert.equal(g.unlinked.length, 2);
  assert.equal(g.byId.get('a').name, '甲');
});

test('兄弟姐妹分支并排，每一条下行线标明对应子女', () => {
  const people = [
    ['a', 'male'],
    ['b', 'female'],
    ['son', 'male'],
    ['daughter', 'female']
  ].map(([id, gender]) => ({ id, name: id, gender }));
  const edges = [{ id: 'ab', type: 'spouse', source: 'a', target: 'b' }];
  for (const source of ['a', 'b'])
    for (const target of ['son', 'daughter'])
      edges.push({ id: source + target, type: 'parent', source, target });
  const g = graph({ people, edges });
  const parentsMid = (g.byId.get('a').x + g.byId.get('b').x) / 2;
  assert.equal((g.byId.get('son').x + g.byId.get('daughter').x) / 2, parentsMid);
  for (const [id, text] of [
    ['son', '儿子'],
    ['daughter', '女儿']
  ]) {
    const label = g.labels.find((l) => l.id === 'child-' + id);
    assert.equal(label.text, text);
    assert.equal(label.x, g.byId.get(id).x);
    assert.ok(label.y > g.byId.get('a').y && label.y < g.byId.get(id).y);
  }
});
