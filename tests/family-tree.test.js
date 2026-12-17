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

test('方案A：乱序双系联姻自动降交叉至0并完成夫妻翻转与视角切换', () => {
  const people = [
    { id: 'p_wife', name: '许婉', gender: 'female', birthYear: 1992 },
    { id: 'p_husb', name: '周辰', gender: 'male', birthYear: 1991, isSelf: true },
    { id: 'p_h_dad', name: '周国栋', gender: 'male', birthYear: 1962 },
    { id: 'p_h_mom', name: '吴梅', gender: 'female', birthYear: 1964 },
    { id: 'p_w_dad', name: '许明哲', gender: 'male', birthYear: 1963 },
    { id: 'p_w_mom', name: '郑秀华', gender: 'female', birthYear: 1965 },
    { id: 'p_h_sis', name: '周瑶', gender: 'female', birthYear: 1995 },
    { id: 'p_h_bil', name: '何飞', gender: 'male', birthYear: 1994 },
    { id: 'p_w_bro', name: '许凯', gender: 'male', birthYear: 1989 },
    { id: 'p_w_sil', name: '唐雪', gender: 'female', birthYear: 1990 },
    { id: 'p_kid1', name: '周安安', gender: 'female', birthYear: 2020 },
    { id: 'p_kid2', name: '周乐乐', gender: 'male', birthYear: 2023 },
    { id: 'p_h_neph', name: '何小阳', gender: 'male', birthYear: 2022 },
    { id: 'p_w_neph', name: '许小晨', gender: 'male', birthYear: 2018 },
    { id: 'p_h_gfa', name: '周老太爷', gender: 'male', birthYear: 1935, deceased: true },
    { id: 'p_w_gma', name: '郑外婆', gender: 'female', birthYear: 1938 }
  ];
  const edges = [
    { id: 'e1', type: 'spouse', source: 'p_wife', target: 'p_husb' },
    { id: 'e2', type: 'spouse', source: 'p_h_dad', target: 'p_h_mom' },
    { id: 'e3', type: 'spouse', source: 'p_w_dad', target: 'p_w_mom' },
    { id: 'e4', type: 'parent', source: 'p_h_dad', target: 'p_husb', kind: 'birth' },
    { id: 'e5', type: 'parent', source: 'p_h_mom', target: 'p_husb', kind: 'birth' },
    { id: 'e6', type: 'parent', source: 'p_w_dad', target: 'p_wife', kind: 'birth' },
    { id: 'e7', type: 'parent', source: 'p_w_mom', target: 'p_wife', kind: 'birth' },
    { id: 'e8', type: 'parent', source: 'p_h_dad', target: 'p_h_sis', kind: 'birth' },
    { id: 'e9', type: 'parent', source: 'p_h_mom', target: 'p_h_sis', kind: 'birth' },
    { id: 'e10', type: 'spouse', source: 'p_h_sis', target: 'p_h_bil' },
    { id: 'e11', type: 'parent', source: 'p_w_dad', target: 'p_w_bro', kind: 'birth' },
    { id: 'e12', type: 'parent', source: 'p_w_mom', target: 'p_w_bro', kind: 'birth' },
    { id: 'e13', type: 'spouse', source: 'p_w_bro', target: 'p_w_sil' },
    { id: 'e14', type: 'parent', source: 'p_husb', target: 'p_kid1', kind: 'birth' },
    { id: 'e15', type: 'parent', source: 'p_wife', target: 'p_kid1', kind: 'birth' },
    { id: 'e16', type: 'parent', source: 'p_husb', target: 'p_kid2', kind: 'birth' },
    { id: 'e17', type: 'parent', source: 'p_wife', target: 'p_kid2', kind: 'birth' },
    { id: 'e18', type: 'parent', source: 'p_h_sis', target: 'p_h_neph', kind: 'birth' },
    { id: 'e19', type: 'parent', source: 'p_h_bil', target: 'p_h_neph', kind: 'birth' },
    { id: 'e20', type: 'parent', source: 'p_w_bro', target: 'p_w_neph', kind: 'birth' },
    { id: 'e21', type: 'parent', source: 'p_w_sil', target: 'p_w_neph', kind: 'birth' },
    { id: 'e22', type: 'parent', source: 'p_h_gfa', target: 'p_h_dad', kind: 'birth' },
    { id: 'e23', type: 'parent', source: 'p_w_gma', target: 'p_w_mom', kind: 'birth' }
  ];

  const gHusb = graph({ people, edges });
  assert.equal(gHusb.algorithm, 'planA');
  assert.equal(gHusb.crossings, 0);
  assert.equal(gHusb.groups.length, 4);
  assert.ok(gHusb.unions.length >= 5);
  assert.equal(gHusb.kinshipCategory('p_w_dad').code, 'inlaw');
  assert.equal(gHusb.kinship('p_w_dad'), '岳父');
  assert.equal(gHusb.kinship('p_w_bro'), '大舅子/小舅子');

  // Switch perspective to child: maternal grandparents become direct bloodline 外公/外婆
  const gKid = graph({ people, edges }, { focusId: 'p_kid1' });
  assert.equal(gKid.kinshipCategory('p_w_dad').code, 'direct');
  assert.equal(gKid.kinship('p_w_dad'), '外公');
  assert.equal(gKid.kinship('p_w_mom'), '外婆');
  assert.equal(gKid.kinship('p_w_bro'), '舅舅');
  assert.equal(gKid.kinship('p_h_gfa'), '曾祖父');
});

test('方案A：再婚链、收养与继亲按婚姻虚节点与区间着色多轨道0交叉排布', () => {
  const people = [
    { id: 'r_ex1', name: '李芳', gender: 'female' },
    { id: 'r_cm', name: '陈明', gender: 'male', isSelf: true },
    { id: 'r_wm', name: '王敏', gender: 'female' },
    { id: 'r_ex2', name: '张伟', gender: 'male' },
    { id: 'r_k1', name: '陈一', gender: 'male' },
    { id: 'r_k2', name: '陈二', gender: 'female' },
    { id: 'r_k3', name: '陈三', gender: 'male' },
    { id: 'r_k4', name: '张小宇', gender: 'male' }
  ];
  const edges = [
    { id: 're7', type: 'spouse', source: 'r_ex1', target: 'r_cm' },
    { id: 're8', type: 'spouse', source: 'r_cm', target: 'r_wm' },
    { id: 're9', type: 'spouse', source: 'r_wm', target: 'r_ex2' },
    { id: 're10', type: 'parent', source: 'r_ex1', target: 'r_k1', kind: 'birth' },
    { id: 're11', type: 'parent', source: 'r_cm', target: 'r_k1', kind: 'birth' },
    { id: 're12', type: 'parent', source: 'r_cm', target: 'r_k2', kind: 'birth' },
    { id: 're13', type: 'parent', source: 'r_wm', target: 'r_k2', kind: 'birth' },
    { id: 're14', type: 'parent', source: 'r_cm', target: 'r_k3', kind: 'adoptive' },
    { id: 're15', type: 'parent', source: 'r_wm', target: 'r_k3', kind: 'adoptive' },
    { id: 're16', type: 'parent', source: 'r_wm', target: 'r_k4', kind: 'birth' },
    { id: 're17', type: 'parent', source: 'r_ex2', target: 'r_k4', kind: 'birth' },
    { id: 're18', type: 'parent', source: 'r_cm', target: 'r_k4', kind: 'step' },
    { id: 're19', type: 'parent', source: 'r_wm', target: 'r_k4', kind: 'step' }
  ];
  const g = graph({ people, edges });
  assert.equal(g.crossings, 0);
  assert.ok(g.trackCount >= 2);
  assert.ok(g.lines.some((l) => l.styleType === 'dashed'));
  assert.ok(g.lines.some((l) => l.styleType === 'dotted'));
  // Multi-marriage chain keeps 陈明 & 王敏 adjacent in the center between ex-spouses
  const xs = ['r_ex1', 'r_cm', 'r_wm', 'r_ex2'].map((id) => g.byId.get(id).x);
  assert.ok(
    (xs[0] < xs[1] && xs[1] < xs[2] && xs[2] < xs[3]) ||
      (xs[0] > xs[1] && xs[1] > xs[2] && xs[2] > xs[3])
  );
});

test('方案A：实体对齐邻域传播 + 1对1匹配 + 带权BFS辈分偏移与冲突环诊断', () => {
  const { computeEntityResolution, checkGenerationConsistency } = require('../cloudfunctions/lifeMuseum/familyMerges');

  const left = [
    { id: 'a_dad', name: '林志远', gender: 'male', year: 1966, claimedBy: '' },
    { id: 'a_groom', name: '林宇', gender: 'male', year: 1994, claimedBy: 'wx_linyu' },
    { id: 'a_bride_stub', name: '苏晴', gender: 'female', year: 1995, claimedBy: '' },
    { id: 'a_kid', name: '林小宝', gender: 'male', year: 2022, claimedBy: '' }
  ];
  const edgesA = [
    { id: 'ae1', type: 'parent', source: 'a_dad', target: 'a_groom' },
    { id: 'ae2', type: 'spouse', source: 'a_groom', target: 'a_bride_stub' },
    { id: 'ae3', type: 'parent', source: 'a_groom', target: 'a_kid' },
    { id: 'ae4', type: 'parent', source: 'a_bride_stub', target: 'a_kid' }
  ];
  const right = [
    { id: 'b_dad', name: '苏大海', gender: 'male', year: 1965, claimedBy: '' },
    { id: 'b_bride', name: '苏晴', gender: 'female', year: 1995, claimedBy: 'wx_suqing' },
    { id: 'b_groom_stub', name: '林宇', gender: 'male', year: 1994, claimedBy: 'wx_linyu' },
    { id: 'b_kid_stub', name: '林小宝', gender: 'male', year: 2022, claimedBy: '' }
  ];
  const edgesB = [
    { id: 'be1', type: 'parent', source: 'b_dad', target: 'b_bride' },
    { id: 'be2', type: 'spouse', source: 'b_bride', target: 'b_groom_stub' },
    { id: 'be3', type: 'parent', source: 'b_bride', target: 'b_kid_stub' },
    { id: 'be4', type: 'parent', source: 'b_groom_stub', target: 'b_kid_stub' }
  ];

  const matches = computeEntityResolution(left, right, edgesA, edgesB);
  assert.equal(matches.length, 3);
  const brideMatch = matches.find((m) => m.bId === 'b_bride');
  assert.equal(brideMatch.aId, 'a_bride_stub');
  assert.ok(brideMatch.reasons.some((r) => r.includes('邻域传播')));
  assert.equal(matches.find((m) => m.bId === 'b_groom_stub').aId, 'a_groom');
  assert.equal(matches.find((m) => m.bId === 'b_kid_stub').aId, 'a_kid');

  // Contradictory cross-generation edge triggers cycle reconstruction
  const conflictEdges = [
    { id: 'ce1', type: 'parent', source: 'gp', target: 'dad' },
    { id: 'ce2', type: 'parent', source: 'dad', target: 'son' },
    { id: 'ce3', type: 'spouse', source: 'son', target: 'wife' },
    { id: 'ce4', type: 'parent', source: 'wdad', target: 'wife' },
    { id: 'ce_bad', type: 'spouse', source: 'gp', target: 'wdad' }
  ];
  const names = new Map([
    ['gp', '赵爷爷'],
    ['dad', '赵爸爸'],
    ['son', '赵明'],
    ['wife', '钱红'],
    ['wdad', '钱岳父']
  ]);
  const check = checkGenerationConsistency(conflictEdges, names);
  assert.equal(check.conflicts.length, 1);
  assert.ok(check.conflicts[0].cycleNames.includes('赵爷爷'));
  assert.ok(check.conflicts[0].cycleNames.includes('钱岳父'));

  // graph() also flags conflict gracefully without crashing layout
  const gConflict = graph({
    people: [...names.entries()].map(([id, name]) => ({ id, name })),
    edges: conflictEdges
  });
  assert.equal(gConflict.conflicts.length, 1);
  assert.equal(gConflict.nodes.length, 5);
});

test('v1.7：伴侣双翼分列、家庭习惯称呼与聚焦脉络高亮', () => {
  const people = [
    { id: 'h_dad', name: '林建国', gender: 'male', side: 'left', familyTag: '林家' },
    { id: 'husb', name: '林宇', gender: 'male', isSelf: true, side: 'center', familyTag: '林家' },
    { id: 'wife', name: '苏晴', gender: 'female', side: 'center', familyTag: '苏家' },
    { id: 'w_dad', name: '苏大海', gender: 'male', side: 'right', familyTag: '苏家', customKinship: '岳父大人' },
    { id: 'kid', name: '林小宝', gender: 'male', side: 'center', familyTag: '共同子女' }
  ];
  const edges = [
    { id: 'e1', type: 'parent', source: 'h_dad', target: 'husb', kind: 'birth' },
    { id: 'e2', type: 'spouse', source: 'husb', target: 'wife' },
    { id: 'e3', type: 'parent', source: 'w_dad', target: 'wife', kind: 'birth' },
    { id: 'e4', type: 'parent', source: 'husb', target: 'kid', kind: 'birth' },
    { id: 'e5', type: 'parent', source: 'wife', target: 'kid', kind: 'birth' }
  ];
  const g = graph({ people, edges, familyA: { name: '林家' }, familyB: { name: '苏家' } });
  assert.equal(g.crossings, 0);
  assert.ok(g.partnerAxis && g.partnerAxis.hasSplit);
  assert.ok(g.byId.get('h_dad').x < g.byId.get('w_dad').x);
  assert.equal(g.byId.get('w_dad').displayKin, '岳父大人');
  assert.equal(g.byId.get('w_dad').kin, '岳父');
  assert.ok(g.lines.some((l) => l.isFocusLine));
  assert.ok(g.lines.some((l) => !l.isFocusLine));
});
