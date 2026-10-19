const { applyData } = require('./pageHarness');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createRepository, setRepositoryFactory, initial } = require('../miniprogram/services/repository');
const { applyOperation } = require('../miniprogram/services/operations');
const { createSyncEngine } = require('../miniprogram/services/syncEngine');
const { validateSnapshot } = require('../cloudfunctions/lifeMuseum/snapshot');
const api = require('../miniprogram/services/apiClient');
const copy = value => JSON.parse(JSON.stringify(value));
function setup() {
  let state; const storage = { fail: false, getStorageSync: () => state ? copy(state) : '', setStorageSync(k, value) { if (this.fail) throw new Error('disk full'); state = copy(value); } };
  const repo = createRepository(storage); repo.savePerson({ name: '爸爸' }); return { repo, storage };
}
test('讲述与追问分别保留，未发送草稿不会进入故事或来源依据', () => {
  const { repo, storage } = setup(); let r = repo.createGuidedRecord('school');
  repo.saveGuidedDraft(r.id, '还没发送的文字\n第二行');
  assert.equal(createRepository(storage).read().records[0].guidance.draft, '还没发送的文字\n第二行');
  r = repo.appendGuidedAnswer(r.id, '我记得张老师。', r.guidance.version);
  r = repo.appendGuidedQuestion(r.id, '张老师是你的亲戚吗？', r.guidance.version, 'ai');
  r = repo.appendGuidedAnswer(r.id, '他教我们数学。', r.guidance.version);
  assert.equal(r.currentText, '我记得张老师。\n\n他教我们数学。'); assert.equal(r.guidance.draft, '');
  assert.equal(r.currentText.includes('亲戚'), false); assert.equal(r.originalText, '我记得张老师。');
  assert.equal(repo.read().events.length, 0); assert.equal(validateSnapshot(repo.read(), repo.read().person.id).records[0].currentText, r.currentText);
});
test('原声回答可追溯且重复提交不重复入文，旧版追问不能覆盖新回答', () => {
  const { repo } = setup(); const r = repo.createGuidedRecord('family'), v = repo.createRecord('voice');
  repo.attachAudio(v.id, 'wxfile://source.mp3', 2000); repo.applyTranscript(v.id, '妈妈常在院子里种花。', 'wxfile://source.mp3', v.inputVersion);
  const a = repo.appendGuidedAnswer(r.id, '妈妈常在院子里种花。', r.guidance.version, v.id);
  const twice = repo.appendGuidedAnswer(r.id, '妈妈常在院子里种花。', r.guidance.version, v.id); assert.equal(twice.currentText, a.currentText); assert.equal(twice.guidance.messages.length, 2);
  assert.throws(() => repo.appendGuidedQuestion(r.id, '旧问题', r.guidance.version, 'ai'), { code: 'STALE_INPUT' });
  const other = repo.createGuidedRecord('family'); assert.throws(() => repo.appendGuidedAnswer(other.id, '伪造转写', other.guidance.version, v.id), { code: 'STALE_INPUT' });
  assert.equal(repo.read().records.find(x => x.id === v.id).audioPath, 'wxfile://source.mp3');
});
test('语音回答保留所属对话，重启后仍能恢复对应问题，不能关联普通文字记录', () => {
  const { repo, storage } = setup(); const parent = repo.createGuidedRecord('school'), voice = repo.createRecord('voice', parent.id);
  const restored = createRepository(storage).read().records.find(r => r.id === voice.id); assert.deepEqual(restored.guidanceParent, { recordId: parent.id, version: parent.guidance.version });
  const text = repo.createRecord('text'); assert.throws(() => repo.createRecord('voice', text.id), { code: 'VALIDATION_ERROR' });
  assert.equal(validateSnapshot(repo.read(), repo.read().person.id).records.find(r => r.id === voice.id).guidanceParent.recordId, parent.id);
});
test('保存失败和长度超限保持已有故事不变，导入不能把助手问题伪装成原文', () => {
  const { repo, storage } = setup(); let r = repo.createGuidedRecord('everyday'); const before = repo.read();
  storage.fail = true; assert.throws(() => repo.appendGuidedAnswer(r.id, '不能丢掉的回答', r.guidance.version), { code: 'STORAGE_WRITE' }); assert.deepEqual(repo.read(), before);
  storage.fail = false; r = repo.appendGuidedAnswer(r.id, '字'.repeat(10000), r.guidance.version);
  assert.throws(() => repo.appendGuidedAnswer(r.id, '再加一句', r.guidance.version), { code: 'TEXT_TOO_LONG' }); assert.equal(repo.read().records[0].currentText.length, 10000);
  const forged = repo.read(); forged.records[0].currentText = '助手编造的故事'; assert.throws(() => validateSnapshot(forged, forged.person.id), { code: 'INVALID_SNAPSHOT' });
});
test('引导草稿通过现有操作队列断网保存，重启后恢复相同记录与对话', async t => {
  let journal; const vault = { read: () => journal ? copy(journal) : null, write(k, value) { journal = copy(value); } };
  const context = { userId: 'user_test', personId: 'person_test', person: { id: 'person_test', name: '爸爸' } };
  const e = createSyncEngine({ context, vault, remote: async () => { throw new Error('offline'); } }); t.after(() => e.dispose());
  let r = e.createGuidedRecord('thoughts'); e.saveGuidedDraft(r.id, '还在想怎么说'); r = e.appendGuidedAnswer(r.id, '最近更想多陪家人。', r.guidance.version);
  await assert.rejects(e.sync(), /offline/);
  const restored = createSyncEngine({ context, vault, remote: async () => { throw new Error('offline'); } }); t.after(() => restored.dispose());
  assert.equal(restored.read().records[0].id, r.id); assert.equal(restored.read().records[0].currentText, r.currentText);
  const replayed = journal.operations.reduce((state, op) => applyOperation(state, op).state, { ...initial(), person: context.person });
  assert.equal(replayed.records[0].guidance.messages[1].content, '最近更想多陪家人。');
});
function pageSetup(t) {
  const { repo, storage } = setup(); setRepositoryFactory(() => repo);
  global.wx = { enableAlertBeforeUnload() {}, disableAlertBeforeUnload() {}, showToast() {}, navigateTo(options) { this.route = options.url; }, showModal(options) { options.success({ confirm: true }); } };
  let definition; global.Page = value => { definition = value; }; const path = require.resolve('../miniprogram/pages/guided/index'); delete require.cache[path]; require(path);
  const make = query => { const p = { ...definition, data: copy(definition.data), setData(patch) { applyData(this.data, patch); } }; p.onLoad(query || {}); p.onShow(); return p; };
  const guide = api.guide, extract = api.extract;
  t.after(() => { setRepositoryFactory(null); api.guide = guide; api.extract = extract; delete global.wx; delete global.Page; });
  return { repo, storage, make };
}
test('聊天页基础引导不调用 AI，发送失败保留输入，重新打开可恢复', async t => {
  const { repo, storage, make } = pageSetup(t), p = make({ topic: 'school' });
  api.guide = () => { throw new Error('basic mode must not call AI'); };
  p.editDraft({ detail: { value: '张老师教过我数学。' } }); storage.fail = true; await p.send(); assert.equal(p.data.draft, '张老师教过我数学。'); assert.match(p.data.saveState, /失败/); p.cleanup();
  storage.fail = false; const reopened = make({ id: p._id }); assert.equal(reopened.data.draft, '张老师教过我数学。');
  await reopened.send(); assert.equal(reopened.data.draft, ''); assert.equal(repo.read().records[0].currentText, '张老师教过我数学。'); assert.equal(reopened.data.messages.length, 3); reopened.cleanup();
});
test('离开再返回时过期 AI 回复不入对话，失败时保留回答并使用基础引导', async t => {
  const { repo, make } = pageSetup(t), p = make(); repo.setGuidedSmart(p._id, true); p.reload();
  let complete; api.guide = () => Object.assign(new Promise(resolve => { complete = resolve; }), { abort() {} });
  p.editDraft({ detail: { value: '今天和好友去散步。' } }); const request = p.send(); const version = repo.read().records[0].guidance.version;
  p.cleanup(); p._active = true; complete({ question: '这是一条过期回复', guidanceVersion: version }); await request;
  assert.equal(repo.read().records[0].guidance.messages.some(m => m.content.includes('过期回复')), false);
  api.guide = () => Object.assign(Promise.reject(new Error('offline')), { abort() {} }); await p.ask();
  assert.match(p.data.notice, /基础引导/); assert.equal(repo.read().records[0].currentText, '今天和好友去散步。'); p.cleanup();
});
test('聊天整理只发送已讲述的原文，形成草稿后仍须核对才入馆', async t => {
  const { repo, make } = pageSetup(t), p = make(); p.editDraft({ detail: { value: '和好友去散步。' } }); await p.send();
  api.extract = input => {
    assert.equal(input.text, '和好友去散步。'); assert.equal(input.text.includes('最近有没有'), false);
    return Object.assign(Promise.resolve({ events: [{ title: '和好友散步', type: '日常', time: require('../miniprogram/utils/events').emptyTime(), location: null, people: ['好友'], summary: '和好友去散步。', evidenceQuote: input.text, issues: [] }], inputVersion: input.inputVersion }), { abort() {} });
  };
  await p.organize(); assert.equal(p.data.preview.count, 1); assert.equal(repo.read().events.length, 0);
  p.review(); assert.match(wx.route, /pages\/confirm/); repo.confirmBatch(p.data.preview.id, false); assert.equal(repo.read().events.length, 1); p.cleanup();
});
test('明确暂停不会成为故事事实，未同意智能追问不会调用 AI', async t => {
  const { repo, make } = pageSetup(t), p = make(); let calls = 0;
  api.guide = () => { calls++; throw new Error('must not call'); };
  wx.showModal = options => options.success({ confirm: false }); await p.toggleSmart(); assert.equal(p.data.smart, false);
  p.editDraft({ detail: { value: '先不聊了' } }); await p.send(); assert.equal(p.data.draft, ''); assert.equal(repo.read().records[0].currentText, ''); assert.equal(repo.read().records[0].guidance.messages.length, 1); assert.equal(calls, 0); assert.match(p.data.notice, /先讲到这里/); p.cleanup();
});
test('阅读旧消息时新追问不抢滚动位置，键盘收起后恢复视区', async t => {
  const { repo, make } = pageSetup(t), p = make(); p.editDraft({ detail: { value: '想起了学校的操场。' } }); await p.send();
  p._windowHeight = 700; p._windowWidth = 390; p._scrollViewport = 300;
  p.onResize({ size: { windowWidth: 390, windowHeight: 440 } }); assert.equal(p._windowHeight, 700);
  p.keyboardChanged({ detail: { height: 260 } }); assert.equal(p.data.viewportHeight, 440);
  p._autoScrollUntil = 0; p.scrollChanged({ detail: { scrollHeight: 1000, scrollTop: 100 } }); assert.equal(p.data.showJump, true); const anchor = p.data.scrollTarget;
  const r = repo.read().records[0]; repo.appendGuidedQuestion(r.id, '操场上发生过什么事？', r.guidance.version, 'basic'); p.reload(); assert.equal(p.data.scrollTarget, anchor); assert.equal(p.data.showJump, true);
  p.scrollLatest(); assert.equal(p.data.showJump, false); assert.equal(p.data.scrollTarget, 'conversation-end');
  p.keyboardChanged({ detail: { height: 0 } }); assert.equal(p.data.viewportHeight, 700); p.cleanup();
});
test('新开讲述前保留未发送的回答，更多菜单不改变 AI 授权', t => {
  const { repo, make } = pageSetup(t), p = make(); let route, items;
  wx.showActionSheet = options => { items = options.itemList; options.success({ tapIndex: 1 }); }; wx.redirectTo = options => { route = options.url; };
  p.editDraft({ detail: { value: '还没说完的记忆' } }); p.newConversation(); assert.match(route, /topic=school/); assert.equal(repo.read().records[0].guidance.draft, '还没说完的记忆'); assert.equal(repo.read().records[0].guidance.smart, false); assert.equal(items.length, 4); p.cleanup();
});
test('续聊跳过空对话，保留尚未发送的草稿，包括已入馆后新写的草稿', () => {
  const { latestGuided } = require('../miniprogram/services/guidance');
  const { repo } = setup(); let old = repo.createGuidedRecord('school');
  assert.equal(latestGuided(repo.read().records), null);
  old = repo.appendGuidedAnswer(old.id, '记得学校门口的大树。', old.guidance.version);
  const empty = repo.createGuidedRecord('family'); repo.saveGuidedDraft(empty.id, '  \n ');
  assert.equal(latestGuided(repo.read().records).id, old.id);
  repo.saveGuidedDraft(empty.id, '妈妈在院子里种花。');
  const records = repo.read().records; records.find(r => r.id === empty.id).updatedAt = Date.now() + 100;
  assert.equal(latestGuided(records).id, empty.id);
  records.forEach(r => { r.status = 'organized'; r.guidance.draft = ''; });
  assert.equal(latestGuided(records), null);
  records[0].guidance.draft = '还有一句想补充'; assert.equal(latestGuided(records).id, records[0].id);
});
function extraction(input) {
  return Object.assign(Promise.resolve({ inputVersion: input.inputVersion, events: [{ title: '一段校园记忆', type: '求学', time: require('../miniprogram/utils/events').emptyTime(), location: null, people: [], summary: input.text, evidenceQuote: input.text, issues: [] }] }), { abort() {} });
}
test('明确连同输入整理时先保存为讲述，不多请求追问，已有草稿直接进入核对', async t => {
  const { repo, make } = pageSetup(t), p = make({ topic: 'school' }); let calls = 0, followups = 0;
  repo.setGuidedSmart(p._id, true); p.reload();
  api.guide = () => { followups++; throw new Error('整理不应另外调用智能追问'); };
  api.extract = input => { calls++; assert.equal(input.text, '学校门口有一棵大树。'); return extraction(input); };
  p.editDraft({ detail: { value: '学校门口有一棵大树。' } }); await p.organize();
  assert.equal(p.data.draft, ''); assert.equal(p.data.hasDraft, false); assert.equal(p.data.preview.count, 1);
  const r = repo.read().records[0]; assert.equal(r.currentText, '学校门口有一棵大树。'); assert.equal(r.guidance.messages.filter(m => m.role === 'user').length, 1);
  await p.organize(); assert.match(wx.route, /pages\/confirm/); assert.equal(calls, 1); assert.equal(repo.read().events.length, 0);
  p.cleanup(); p.onShow(); assert.equal(followups, 0);
  repo.confirmBatch(p.data.preview.id, false); p.cleanup(); p.onShow(); assert.equal(followups, 0); p.cleanup();
});
test('连同输入整理保存失败时不发 AI 请求，重试能恢复并清除失败提示', async t => {
  const { repo, storage, make } = pageSetup(t), p = make(); let calls = 0;
  api.extract = input => { calls++; return extraction(input); };
  p.editDraft({ detail: { value: '这句不能遗漏。' } }); storage.fail = true; await p.organize();
  assert.equal(calls, 0); assert.equal(p.data.draft, '这句不能遗漏。'); assert.equal(p.data.saveFailed, true); assert.equal(repo.read().records[0].currentText, '');
  storage.fail = false; p.retrySave(); assert.equal(p.data.saveFailed, false); assert.equal(p.data.error, '');
  await p.organize(); assert.equal(calls, 1); assert.equal(repo.read().records[0].currentText, '这句不能遗漏。'); p.cleanup();
});
test('跳过智能追问后可继续，迟到回复不能插入，新输入仍作为草稿保留', async t => {
  const { repo, make } = pageSetup(t), p = make(); repo.setGuidedSmart(p._id, true); p.reload();
  let complete, aborted = false;
  api.guide = () => Object.assign(new Promise(resolve => { complete = resolve; }), { abort() { aborted = true; } });
  p.editDraft({ detail: { value: '学校有一棵大树。' } }); const pending = p.send();
  const version = repo.read().records[0].guidance.version; assert.equal(p.data.asking, true);
  p.editDraft({ detail: { value: '树下还有一张长椅。' } }); p.skipQuestion();
  assert.equal(aborted, true); assert.equal(p.data.asking, false); assert.equal(p.data.smart, true); assert.equal(p.data.draft, '树下还有一张长椅。');
  complete({ guidanceVersion: version, question: '这条迟到回复不应显示' }); await pending;
  assert.equal(repo.read().records[0].guidance.messages.length, 3); assert.equal(repo.read().records[0].currentText, '学校有一棵大树。');
  p.cleanup(); assert.equal(repo.read().records[0].guidance.draft, '树下还有一张长椅。');
});
test('最后一句超出原文上限时保留输入和原文，整理失败后也可自行整理', async t => {
  const { repo, make } = pageSetup(t), p = make(); let calls = 0;
  let r = repo.read().records[0]; repo.appendGuidedAnswer(r.id, '字'.repeat(9999), r.guidance.version); p.reload();
  api.extract = () => { calls++; return Object.assign(Promise.reject(new Error('offline')), { abort() {} }); };
  p.editDraft({ detail: { value: '补充' } }); await p.organize();
  assert.equal(calls, 0); assert.equal(p.data.draft, '补充'); assert.equal(repo.read().records[0].currentText.length, 9999);
  p.editDraft({ detail: { value: '' } }); await p.organize(); assert.equal(calls, 1); assert.equal(p.data.canManualOrganize, true);
  p.manualOrganize(); assert.match(wx.route, /pages\/confirm/); assert.equal(repo.read().events.length, 0); p.cleanup();
});
test('语音转写草稿的来源经离线队列重放与重启恢复，发送后仍能找到原声', async t => {
  let journal; const vault = { read: () => journal ? copy(journal) : null, write(k, value) { journal = copy(value); } };
  const context = { userId: 'user_voice', personId: 'person_voice', person: { id: 'person_voice', name: '示例人物' } };
  const make = () => createSyncEngine({ context, vault, remote: async () => { throw new Error('offline'); } });
  const engine = make(); t.after(() => engine.dispose());
  const parent = engine.createGuidedRecord('school'), source = engine.createRecord('voice', parent.id);
  engine.attachAudio(source.id, 'wxfile://saved-source.mp3', 2200); engine.applyTranscript(source.id, '学校门口的大树。', 'wxfile://saved-source.mp3', source.inputVersion);
  engine.saveGuidedDraft(parent.id, '我记得学校门口的大树。', [source.id]); await assert.rejects(engine.sync(), /offline/);
  const restored = make(); t.after(() => restored.dispose());
  assert.deepEqual(restored.read().records.find(r => r.id === parent.id).guidance.draftSourceRecordIds, [source.id]);
  restored.appendGuidedAnswer(parent.id, '我记得学校门口的大树。', parent.guidance.version, [source.id]);
  const replayed = journal.operations.reduce((state, operation) => applyOperation(state, operation).state, { ...initial(), person: context.person });
  const validated = validateSnapshot(replayed, context.personId), answer = validated.records.find(r => r.id === parent.id).guidance.messages[1];
  assert.deepEqual(answer.sourceRecordIds, [source.id]); assert.equal(validated.records.find(r => r.id === source.id).originalTranscript, '学校门口的大树。');
});

test('重读相同对话不重复刷新，完整原件留在逻辑层，整理仍使用完整正文', async t => {
  const { make } = pageSetup(t), p = make(); p.editDraft({ detail: { value: '学校门口有一棵大树。' } }); await p.send(); p.reload();
  assert.deepEqual(Object.keys(p.data.record).sort(), ['id', 'status']); assert.ok(p._record.guidance.messages.length);
  const original = p.setData; let calls = 0; p.setData = function(patch) { calls++; original.call(this, patch); }; p.reload(); p.reload(); assert.equal(calls, 0);
  api.extract = input => { assert.equal(input.text, '学校门口有一棵大树。'); return extraction(input); }; await p.organize(); assert.equal(p.data.preview.count, 1); p.cleanup();
});
