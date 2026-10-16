const test = require('node:test');
const assert = require('node:assert/strict');
const { createRepository } = require('../miniprogram/services/repository');
const { groupEvents, validateEvent, emptyTime } = require('../miniprogram/utils/events');
const fixture = require('../miniprogram/fixtures/example');
const copy = x => JSON.parse(JSON.stringify(x));
function setup() {
  let disk;
  const storage = { fail: false, getStorageSync() { return disk ? copy(disk) : ''; }, setStorageSync(k, value) { if (this.fail) throw new Error('quota'); disk = copy(value); } };
  const repo = createRepository(storage); repo.savePerson({ name: '爸爸', birthYear: '', bio: '' });
  const r = repo.createRecord('text');
  const saved = repo.saveRecord(r.id, { currentText: fixture.text }, true);
  const b = repo.storeBatch(r.id, saved.inputVersion, saved.currentText, fixture.events);
  return { repo, storage, r: saved, b };
}
test('最小建档、原始正文换行与草稿持久恢复', () => {
  const { repo, storage, r } = setup();
  assert.equal(repo.read().person.birthYear, null);
  const original = r.currentText;
  repo.saveRecord(r.id, { currentText: original + '\n\n后来又搬了一次家。' }, false);
  const restored = createRepository(storage).read().records[0];
  assert.equal(restored.originalText, original);
  assert.equal(restored.currentText, original + '\n\n后来又搬了一次家。');
});
test('只入馆勾选节点、自动建馆、两个视图同源、同批次幂等', () => {
  const { repo, b } = setup(); const candidates = copy(b.candidates); candidates[1].selected = false;
  repo.saveCandidates(b.id, candidates); const created = repo.confirmBatch(b.id, false);
  assert.equal(created.length, 2); assert.equal(repo.read().museum.name, '爸爸的人生博物馆');
  repo.confirmBatch(b.id, false); assert.equal(repo.read().events.length, 2);
  assert.equal(repo.read().events.every(e => e.recordId === b.recordId && e.batchId === b.id), true);
  const groups = groupEvents(repo.read().events); assert.equal(groups.dated[0].timeLabel, '1986年前后');
  assert.equal(groups.dated[0].time.month, null); assert.equal(groups.undated[0].timeLabel, '小时候'); assert.equal(groups.undated[0].location, null);
});
test('输入修改后旧候选与异步结果被拒绝，已确认节点不受影响', () => {
  const { repo, r, b } = setup(); repo.confirmBatch(b.id, false);
  const pending = repo.storeBatch(r.id, r.inputVersion, r.currentText, fixture.events);
  repo.saveRecord(r.id, { currentText: r.currentText + '新内容' }, true);
  assert.throws(() => repo.confirmBatch(pending.id, true), { code: 'STALE_INPUT' });
  assert.throws(() => repo.storeBatch(r.id, r.inputVersion, r.currentText, fixture.events), { code: 'STALE_INPUT' });
  assert.equal(repo.read().events.filter(e => e.status === 'confirmed').length, 3);
});
test('重新提取需明确替换，取消保留旧节点和其他记录', () => {
  const { repo, r, b } = setup(); repo.confirmBatch(b.id, false);
  const other = repo.createRecord('text'); const r2 = repo.saveRecord(other.id, { currentText: fixture.text }, true);
  const b2 = repo.storeBatch(r2.id, r2.inputVersion, r2.currentText, [fixture.events[0]]); repo.confirmBatch(b2.id, false);
  const next = repo.storeBatch(r.id, r.inputVersion, r.currentText, [fixture.events[1]]);
  assert.throws(() => repo.confirmBatch(next.id, false), { code: 'REPLACE_REQUIRED' });
  assert.equal(repo.read().events.filter(e => e.status === 'confirmed').length, 4);
  repo.confirmBatch(next.id, true);
  assert.equal(repo.read().events.filter(e => e.status === 'confirmed').length, 2);
  assert.equal(repo.read().events.find(e => e.recordId === r2.id).status, 'confirmed');
  assert.equal(repo.read().batches.find(x => x.id === b.id).inputTextSnapshot, fixture.text);
});
test('事务写失败不产生半个博物馆或孤立节点，重试只创建一批', () => {
  const { repo, storage, b } = setup(); const before = repo.read(); storage.fail = true;
  assert.throws(() => repo.confirmBatch(b.id, false), { code: 'STORAGE_WRITE' });
  assert.deepEqual(repo.read(), before); storage.fail = false; repo.confirmBatch(b.id, false); repo.confirmBatch(b.id, false);
  assert.equal(repo.read().events.length, 3);
});
test('修改节点两视图一致、撤回不删除来源、重新入馆保留同记录的其他节点', () => {
  const { repo, r, b } = setup(); const nodes = repo.confirmBatch(b.id, false);
  repo.updateEvent(nodes[0].id, { title: '搬到县城的新生活' }); assert.equal(groupEvents(repo.read().events).dated[0].title, '搬到县城的新生活');
  repo.withdrawEvent(nodes[0].id); assert.equal(repo.read().records[0].originalText, r.originalText);
  assert.equal(repo.read().events.filter(e => e.status === 'confirmed').length, 2);
  const restore = repo.read().batches.find(x => x.restore); repo.confirmBatch(restore.id, false);
  assert.equal(repo.read().events.filter(e => e.status === 'confirmed').length, 3);
});
test('空提取可手动建立候选、不勾选不入馆、依据不可伪造', () => {
  const { repo, r } = setup(); const b = repo.storeBatch(r.id, r.inputVersion, r.currentText, []);
  assert.throws(() => repo.confirmBatch(b.id, false), { code: 'EMPTY_SELECTION' });
  repo.saveCandidates(b.id, [Object.assign(copy(fixture.events[0]), { id: 'manual', selected: true })]);
  assert.equal(repo.confirmBatch(b.id, false).length, 1);
  assert.throws(() => validateEvent(Object.assign(copy(fixture.events[0]), { evidenceQuote: '虚构原文' }), fixture.text));
});
test('语音路径持久化、转写原文冻结、旧转写不覆盖新版本', () => {
  const { repo, storage } = setup(); const voice = repo.createRecord('voice');
  repo.attachAudio(voice.id, 'wxfile://saved-audio.mp3', 6000);
  const transcript = repo.applyTranscript(voice.id, fixture.text, 'wxfile://saved-audio.mp3', voice.inputVersion);
  repo.saveRecord(voice.id, { currentText: '校对后的正文' }, true);
  const v = createRepository(storage).read().records.find(x => x.id === voice.id);
  assert.equal(v.originalTranscript, fixture.text); assert.equal(v.audioPath, 'wxfile://saved-audio.mp3');
  assert.equal(v.currentText, '校对后的正文');
  assert.throws(() => repo.applyTranscript(voice.id, '新识别', v.audioPath, transcript.inputVersion), { code: 'STALE_INPUT' });
});
test('时间保持原貌，非法精度与人为日期被拒绝', () => {
  const event = copy(fixture.events[0]); event.time.month = 1; assert.throws(() => validateEvent(event, fixture.text));
  const childhood = copy(fixture.events[2]); childhood.time.startYear = 1960; assert.throws(() => validateEvent(childhood, fixture.text));
  const age = copy(fixture.events[2]); age.time = Object.assign(emptyTime(), { raw: '大约十岁', precision: 'age', approximate: true }); validateEvent(age, fixture.text);
});
test('示例显式标记且重复加载幂等', () => {
  const { repo } = setup(); const one = repo.loadExample(fixture), two = repo.loadExample(fixture);
  assert.equal(one.id, two.id); assert.equal(one.isExample, true);
  const b = repo.read().batches.find(x => x.recordId === one.id); const nodes = repo.confirmBatch(b.id, false);
  assert.equal(nodes.every(e => e.isExample), true);
});
