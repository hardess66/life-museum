const test = require('node:test'), assert = require('node:assert/strict');
const { createRepository, setRepositoryFactory } = require('../miniprogram/services/repository');
const { editorDefinition } = require('../miniprogram/services/storyEditor');
const { applyData } = require('./pageHarness');
const api = require('../miniprogram/services/apiClient');
function repo() { let state; const r = createRepository({ getStorageSync: () => state || '', setStorageSync: (k, v) => { state = v; } }); r.savePerson({ name: '示例人物' }); return r; }
test('普通编辑页的旧整理请求返回时，不写入候选或清除新请求的等待状态', async t => {
  const repository = repo(); setRepositoryFactory(() => repository); let route; global.wx = { navigateTo: options => { route = options.url; }, showToast() {} };
  const record = repository.createRecord('text'); repository.saveRecord(record.id, { currentText: '学校门口的大树。' }, true);
  const def = editorDefinition('text'), p = { ...def, data: JSON.parse(JSON.stringify(def.data)), setData(patch) { applyData(this.data, patch); } }; p.onLoad({ id: record.id });
  const original = api.extract, pending = [];
  api.extract = input => { let resolve; const request = Object.assign(new Promise(done => { resolve = done; }), { abort() {} }); pending.push({ request, input, resolve }); return request; };
  t.after(() => { p.leaveEditor(); setRepositoryFactory(null); api.extract = original; delete global.wx; });
  const old = p.extract(); p.leaveEditor(); p.onShow(); const current = p.extract();
  pending[0].resolve({ inputVersion: pending[0].input.inputVersion, events: [] }); await old; assert.equal(repository.read().batches.length, 0); assert.equal(p.data.extracting, true); assert.equal(p._request, pending[1].request);
  pending[1].resolve({ inputVersion: pending[1].input.inputVersion, events: [] }); await current; assert.equal(repository.read().batches.length, 1); assert.equal(p.data.extracting, false); assert.match(route, /pages\/confirm/);
});
test('切换人物后，旧编辑页面不能将文字写入新人物', t => {
  const first = repo(), second = repo(); setRepositoryFactory(() => first); global.wx = { showToast() {} };
  const def = editorDefinition('text'), p = { ...def, data: JSON.parse(JSON.stringify(def.data)), setData(patch) { applyData(this.data, patch); } }; p.onLoad({}); p.edit({ currentTarget: { dataset: { field: 'text' } }, detail: { value: '属于原人物的文字' } });
  setRepositoryFactory(() => second); assert.equal(p.flush(false), null); assert.equal(second.read().records.length, 0); assert.equal(first.read().records[0].currentText, ''); assert.equal(p.data.text, '属于原人物的文字'); assert.match(p.data.error, /人物或账号/);
  t.after(() => { p._dirty = false; p.leaveEditor(); setRepositoryFactory(null); delete global.wx; });
});
