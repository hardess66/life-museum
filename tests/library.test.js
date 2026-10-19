const test = require('node:test'), assert = require('node:assert/strict');
const { createRepository } = require('../miniprogram/services/repository');
const { libraryRecords, queryRecords } = require('../miniprogram/services/library');
const { emptyTime } = require('../miniprogram/utils/events');
function setup() { let state; const repo = createRepository({ getStorageSync: () => state || '', setStorageSync: (key, value) => { state = value; } }); repo.savePerson({ name: '示例人物' }); return repo; }
function text(repo, content, title = '') { const r = repo.createRecord('text'); return repo.saveRecord(r.id, { currentText: content, title }, true); }
function confirm(repo, r) { const b = repo.storeBatch(r.id, r.inputVersion, r.currentText, [{ title: '湖边散步', summary: r.currentText, evidenceQuote: r.currentText, time: emptyTime(), type: '友情', people: [], location: null, issues: [] }]); repo.confirmBatch(b.id, false); }
test('列表隐藏未开始的空记录，保留手写标题、原声和清空正文后的原件', () => {
  const repo = setup(); repo.createRecord('text'); repo.createRecord('voice'); repo.createGuidedRecord(); const saved = text(repo, '以前的故事'); repo.saveRecord(saved.id, { currentText: '' }, false);
  const title = repo.createRecord('text'); repo.saveRecord(title.id, { title: '下次想讲的事' }, false); const voice = repo.createRecord('voice'); repo.attachAudio(voice.id, 'wxfile://voice', 2000);
  const before = repo.read(), list = libraryRecords(before); assert.equal(list.length, 3); assert.ok(list.find(r => r.id === saved.id)); assert.deepEqual(repo.read(), before, '展示逻辑不删除原件');
});
test('已关联的聊天原声合并展示，未转写的原声始终有继续入口', () => {
  const repo = setup(), parent = repo.createGuidedRecord('school'), source = repo.createRecord('voice', parent.id);
  repo.attachAudio(source.id, 'wxfile://source', 2000); let list = libraryRecords(repo.read()); assert.equal(list.length, 1); assert.match(list[0].url, new RegExp(parent.id)); assert.equal(list[0].openLabel, '继续转写');
  repo.applyTranscript(source.id, '张老师教数学。', 'wxfile://source', source.inputVersion); repo.saveGuidedDraft(parent.id, '张老师教数学。', [source.id]); list = libraryRecords(repo.read());
  assert.equal(list.length, 1); assert.equal(list[0].id, parent.id); assert.equal(list[0].statusLabel, '有未发送的文字');
});
test('入馆、待核对和新草稿状态准确，撤回后的记录重新归入待整理', () => {
  const repo = setup(); const r = text(repo, '和好友在湖边散步。'); confirm(repo, r); let list = libraryRecords(repo.read()); assert.equal(list[0].title, '湖边散步'); assert.equal(list[0].bucket, 'done');
  repo.withdrawEvent(repo.read().events[0].id); list = libraryRecords(repo.read()); assert.equal(list[0].bucket, 'pending'); assert.equal(list[0].statusLabel, '待核对');
  const parent = repo.createGuidedRecord(); repo.appendGuidedAnswer(parent.id, '想起了张老师。', parent.guidance.version); confirm(repo, repo.read().records.find(r => r.id === parent.id)); repo.saveGuidedDraft(parent.id, '还想补充。'); list = libraryRecords(repo.read()); assert.equal(list.find(r => r.id === parent.id).bucket, 'pending');
});
test('搜索兼容全半角、大小写及多个关键词，分组过滤后分页不重复', () => {
  const repo = setup(); for (let i = 0; i < 47; i++) text(repo, '张老师在 Room A 讲数学 ' + i); text(repo, '李老师教画画。');
  const items = libraryRecords(repo.read()), first = queryRecords(items, '张老师 ＲＯＯＭ', 'pending'); assert.equal(first.records.length, 20); assert.equal(first.resultCount, 47); assert.equal(first.hasMore, true);
  const second = queryRecords(items, '张老师 room', 'pending', 40); assert.equal(second.records.length, 40); assert.deepEqual(second.records.slice(0, 20), first.records); assert.equal(new Set(second.records.map(r => r.id)).size, 40);
  assert.equal(queryRecords(items, '张老师', 'done').resultCount, 0); assert.equal(queryRecords(items, '不存在', 'all').resultCount, 0); assert.equal(first.records[0].search, undefined);
});
