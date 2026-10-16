const test = require('node:test');
const assert = require('node:assert/strict');
const { validateOutput } = require('../server/schema');
const { createRepository } = require('../miniprogram/services/repository');
const { validateEvent } = require('../miniprogram/utils/events');
const text = '2022年10月17日下午三点，我和好友小林坐在校园湖边的长椅上。我们聊起备考的辛苦、对专业的迷茫和去远方的心愿。直到夕阳落下，我们才走回宿舍。';
const memory = () => ({ title: '湖边的一个下午', type: '青春片段', summary: '和好友小林在湖边聊天，谈起备考、迷茫和心愿，一起待到夕阳落下。', time: { raw: '2022年10月17日下午三点', precision: 'day', approximate: false, startYear: 2022, endYear: null, month: 10, day: 17 }, location: '校园湖边', people: ['小林'], evidenceQuote: text, issues: [] });
const result = value => validateOutput({ events: [value] }, text).events[0];
test('普通相处、感受和自定义记忆类型可确认入馆，仍保留完整来源', () => {
  const event = result(memory()); validateEvent(event, text);
  let state; const repo = createRepository({ getStorageSync: () => state || '', setStorageSync: (key, value) => { state = value; } });
  repo.savePerson({ name: '测试人物' }); const r = repo.createRecord('text'), saved = repo.saveRecord(r.id, { currentText: text }, true);
  const batch = repo.storeBatch(r.id, saved.inputVersion, text, [event]); repo.confirmBatch(batch.id, false);
  assert.equal(repo.read().events[0].type, '青春片段'); assert.equal(repo.read().records[0].originalText, text); assert.match(repo.read().events[0].summary, /迷茫和心愿/);
});
test('引用的空白及标点差异还原成连续原文，不改写用户原文', () => {
  const event = memory(); event.evidenceQuote = '我和好友 小林坐在校园湖边的长椅上,我们聊起备考的辛苦,对专业的迷茫和去远方的心愿。';
  const out = result(event); assert.ok(text.includes(out.evidenceQuote)); assert.match(out.evidenceQuote, /长椅上。我们/); assert.match(out.evidenceQuote, /辛苦、/);
});
test('不完整或无效日期保留原始时间描述，数字留空交给用户核对', () => {
  for (const fields of [{ month: 2, day: 31 }, { startYear: null }]) {
    const event = memory(); Object.assign(event.time, fields); const out = result(event);
    assert.equal(out.time.raw, memory().time.raw); assert.equal(out.time.precision, 'unknown');
    for (const key of ['startYear', 'endYear', 'month', 'day']) assert.equal(out.time[key], null);
    assert.ok(out.issues.length);
  }
});
test('低精度时间清除额外月日，不凭模型多填的字段提升精度', () => {
  const event = memory(); Object.assign(event.time, { precision: 'year', raw: '2022年', endYear: 2022 });
  const out = result(event); assert.equal(out.time.precision, 'year'); assert.equal(out.time.startYear, 2022); assert.equal(out.time.month, null); assert.equal(out.time.day, null); assert.equal(out.time.endYear, null);
});
test('不确定人物称呼省略并提示核对，不因此丢失整个记忆', () => {
  const event = memory(); event.people = ['小林', '人物B']; const out = result(event);
  assert.deepEqual(out.people, ['小林']); assert.ok(out.issues.some(s => /人物称呼/.test(s)));
});
test('单条候选依据错误不阻断其他可用候选，提示用户补充遗漏', () => {
  const broken = { ...memory(), evidenceQuote: '从未出现的虚构内容' };
  const out = validateOutput({ events: [broken, memory()] }, text);
  assert.equal(out.events.length, 1); assert.match(out.events[0].issues[0], /1 条候选/);
});
test('全部依据无法匹配时仍拒绝，不拿整段原文替伪造依据兜底', () => {
  assert.throws(() => result({ ...memory(), evidenceQuote: '从未出现的虚构内容' }), { code: 'INVALID_AI_OUTPUT' });
  assert.throws(() => validateEvent({ ...memory(), type: 'x'.repeat(31) }, text), { code: 'VALIDATION_ERROR' });
});
test('候选编辑器保留未知类型，自定义标签不会显示成出生', () => {
  let def; global.Component = value => { def = value; }; require('../miniprogram/components/event-form/index'); delete global.Component;
  const event = memory(), instance = { data: { ...def.data, value: event }, setData(patch) { Object.assign(this.data, patch); }, triggerEvent(name, detail) { this.changed = detail.value; } };
  def.observers.value.call(instance, event); assert.equal(instance.data.types[instance.data.typeIndex], event.type);
  def.methods.chooseType.call(instance, { detail: { value: instance.data.typeIndex } }); assert.equal(instance.changed.type, '青春片段');
});
