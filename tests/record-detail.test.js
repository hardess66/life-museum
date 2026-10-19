const test = require('node:test'), assert = require('node:assert/strict');
const { createRepository, setRepositoryFactory } = require('../miniprogram/services/repository');
const { applyData } = require('./pageHarness');
test('记录详情按需展开完整原文，十段以上原声可分页查看，不丢失来源', t => {
  let state, definition; const repo = createRepository({ getStorageSync: () => state || '', setStorageSync: (k, v) => { state = v; } }); repo.savePerson({ name: '示例人物' }); setRepositoryFactory(() => repo);
  const parent = repo.createGuidedRecord(); repo.appendGuidedAnswer(parent.id, '学校门口有一棵大树。', parent.guidance.version);
  repo.saveGuidedDraft(parent.id, '还有一句没说完。');
  for (let i = 0; i < 12; i++) { const v = repo.createRecord('voice', parent.id); repo.attachAudio(v.id, 'cloud://source-' + i, 2000); }
  global.Page = value => { definition = value; }; global.wx = {}; const file = require.resolve('../miniprogram/pages/record-detail/index'); delete require.cache[file]; require(file);
  const p = { ...definition, data: JSON.parse(JSON.stringify(definition.data)), setData(patch) { applyData(this.data, patch); } }; p.onLoad({ id: parent.id }); p.reload();
  assert.equal(p.data.hasDraft, true); assert.equal(p.data.originalText, ''); assert.equal(p.data.record.originalText, undefined); assert.equal(p.data.sourceCount, 12); assert.equal(p.data.sources.length, 10); assert.equal(p.data.hasMoreSources, true);
  p.toggleOriginal(); assert.equal(p.data.originalText, '学校门口有一棵大树。'); p.toggleOriginal(); assert.equal(p.data.originalText, ''); p.moreSources(); assert.equal(p.data.sources.length, 12); assert.equal(p.data.hasMoreSources, false); assert.equal(repo.read().records.length, 13);
  t.after(() => { setRepositoryFactory(null); delete global.Page; delete global.wx; });
});
