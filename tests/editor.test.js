const test = require('node:test');
const assert = require('node:assert/strict');
const { editorDefinition } = require('../miniprogram/services/storyEditor');
const { getRepository } = require('../miniprogram/services/repository');
const api = require('../miniprogram/services/apiClient');
const fixture = require('../miniprogram/fixtures/example');
let disk = '', fail = false;
global.wx = { getStorageSync: () => disk ? JSON.parse(JSON.stringify(disk)) : '', setStorageSync(k, v) { if (fail) throw new Error('quota'); disk = JSON.parse(JSON.stringify(v)); }, enableAlertBeforeUnload() {}, disableAlertBeforeUnload() {}, showToast() {}, navigateTo() { throw new Error('stale result must not navigate'); } };
const repo = getRepository(); repo.savePerson({ name: '爸爸' });
function page(id) { const def = editorDefinition('text'); const p = Object.assign({}, def, { data: JSON.parse(JSON.stringify(def.data)), setData(patch) { Object.assign(this.data, patch); } }); p.onLoad(id ? { id } : {}); return p; }
function input(p, value) { p.edit({ currentTarget: { dataset: { field: 'text' } }, detail: { value } }); }
test('编辑器保存失败不报成功，离页后的未保存内容在本次运行中可找回', () => {
  const p = page(); const id = p.data.record.id; input(p, '两段未保存的文字\n\n第二段。'); fail = true;
  assert.equal(p.flush(true), null); assert.match(p.data.saveState, /保存失败/); p.leaveEditor();
  fail = false; const reopened = page(id); assert.equal(reopened.data.text, '两段未保存的文字\n\n第二段。'); assert.match(reopened.data.error, /找回/);
  assert.ok(reopened.flush(true)); reopened.leaveEditor(); assert.equal(repo.read().records.find(r => r.id === id).currentText, '两段未保存的文字\n\n第二段。');
});
test('提取返回时先保存尚未防抖落盘的新输入，拒绝旧候选', async () => {
  const p = page(); input(p, fixture.text); const r = p.flush(true);
  const original = api.extract; let complete;
  api.extract = () => { const request = new Promise(resolve => { complete = resolve; }); request.abort = () => {}; return request; };
  try {
    const task = p.extract(); input(p, fixture.text + '\n新内容'); complete({ events: fixture.events, inputVersion: r.inputVersion }); await task;
    assert.match(p.data.error, /内容已修改/); assert.equal(repo.read().batches.filter(b => b.recordId === r.id).length, 0); assert.equal(repo.read().records.find(x => x.id === r.id).currentText, fixture.text + '\n新内容');
  } finally { api.extract = original; p.leaveEditor(); }
});
test('AI 失败后可手动整理，保留原文且未经确认不创建正式节点', async () => {
  const p = page(); input(p, '和好友在湖边坐了一下午，谈起未来的心愿。');
  const original = api.extract, navigate = wx.navigateTo; let route;
  api.extract = () => Object.assign(Promise.reject(new Error('AI 暂未形成候选')), { abort() {} });
  wx.navigateTo = options => { route = options.url; };
  try {
    await p.extract(); assert.equal(p.data.canManualOrganize, true); p.manualOrganize();
    const state = repo.read(), batch = state.batches.find(b => b.recordId === p._id);
    assert.equal(batch.candidates[0].manual, true); assert.equal(batch.candidates[0].evidenceQuote, p.data.text);
    assert.equal(state.events.filter(e => e.recordId === p._id).length, 0); assert.match(route, /pages\/confirm/);
  } finally { api.extract = original; wx.navigateTo = navigate; p.leaveEditor(); }
});
