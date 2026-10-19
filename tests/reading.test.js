const test = require('node:test');
const assert = require('node:assert/strict');
const { read, save, readablePage } = require('../miniprogram/services/reading');
function platform() {
  const values = new Map();
  return { values, getStorageSync: key => values.get(key), setStorageSync: (key, value) => values.set(key, value) };
}
test('阅读设置默认大字与点击录音，损坏或不可读的设置可恢复', () => {
  const wx = platform(); assert.deepEqual(read(wx), { size: 20, voiceControl: 'tap' });
  wx.values.set('lifeMuseum.reading.v1', { size: 4, voiceControl: 'unknown' }); assert.deepEqual(read(wx), { size: 20, voiceControl: 'tap' });
  assert.deepEqual(read({ getStorageSync() { throw new Error('disk'); } }), { size: 20, voiceControl: 'tap' });
  assert.throws(() => save({ size: 100 }, wx)); assert.throws(() => save({ voiceControl: 'automatic' }, wx));
});
test('字号和录音偏好独立更新，重开恢复且不修改故事存储', () => {
  const wx = platform(); wx.values.set('story', 'original');
  save({ voiceControl: 'hold' }, wx); save({ size: 24 }, wx);
  assert.deepEqual(read(wx), { size: 24, voiceControl: 'hold' }); assert.equal(wx.values.get('story'), 'original'); assert.equal(wx.values.size, 2);
});
test('页面返回时同步全局字号，保留原有生命周期参数、this 和返回值', t => {
  const wx = platform(); global.wx = wx; t.after(() => delete global.wx);
  const hooks = [], definition = readablePage({ data: { content: 'draft' }, onLoad(q) { hooks.push([this, q]); return 'loaded'; }, onShow() { return this.data.content; } });
  const page = { ...definition, data: { ...definition.data }, setData(patch) { Object.assign(this.data, patch); } };
  assert.equal(page.onLoad({ id: 'record' }), 'loaded'); assert.equal(hooks[0][0], page); assert.equal(hooks[0][1].id, 'record');
  save({ size: 24, voiceControl: 'hold' }, wx); assert.equal(page.onShow(), 'draft'); assert.equal(page.data.readingSize, 24); assert.match(page.data.readingStyle, /--body-size:24px/); assert.equal(page.data.voiceControl, 'hold');
});
test('偏好写入失败保留当前字号并明确提示，录音期间不能切换方式', t => {
  const wx = platform(); global.wx = wx; t.after(() => delete global.wx); let toast;
  wx.showToast = value => { toast = value.title; };
  const page = { ...readablePage({}), data: {}, setData(patch) { Object.assign(this.data, patch); } }; page.onLoad();
  wx.setStorageSync = () => { throw new Error('disk full'); };
  page.setReadingSize({ currentTarget: { dataset: { size: 24 } } }); assert.equal(page.data.readingSize, 20); assert.match(toast, /未保存/);
  page.data.voiceBusy = true; toast = null; page.chooseVoiceControl({ currentTarget: { dataset: { control: 'hold' } } }); assert.equal(page.data.voiceControl, 'tap'); assert.equal(toast, null);
});
