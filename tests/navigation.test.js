const test = require('node:test'), assert = require('node:assert/strict');
function setup(t) {
  let definition, route = 'pages/mine/index', next, toast;
  global.Component = value => { definition = value; };
  global.getCurrentPages = () => [{ route }];
  global.wx = { getStorageSync: () => ({ size: 24 }), switchTab: options => { next = options; }, showToast: options => { toast = options.title; } };
  const file = require.resolve('../miniprogram/custom-tab-bar/index'); delete require.cache[file]; require(file);
  const bar = { ...definition.methods, data: { ...definition.data }, setData(value) { Object.assign(this.data, value); } };
  t.after(() => { delete global.Component; delete global.getCurrentPages; delete global.wx; });
  return { bar, refresh: () => definition.lifetimes.attached.call(bar), route: value => { route = value; }, next: () => next, toast: () => toast };
}
test('大字导航跟随实际页面选中态，字号偏好也应用到底部导航', t => {
  const h = setup(t); h.refresh(); assert.equal(h.bar.data.selected, 3); assert.equal(h.bar.data.labelSize, 22);
  h.route('pages/museum/index'); h.bar.refresh(); assert.equal(h.bar.data.selected, 1);
});
test('导航切换防止重复点击，失败不伪造已切换状态，可再次重试', t => {
  const h = setup(t); h.refresh(); const event = { currentTarget: { dataset: { index: 0 } } };
  h.bar.switchTab(event); const first = h.next(); assert.equal(first.url, '/pages/life/index');
  h.bar.switchTab(event); assert.equal(h.next(), first); assert.equal(h.bar.data.selected, 3);
  first.fail(); first.complete(); assert.match(h.toast(), /重试/); h.bar.switchTab(event); assert.notEqual(h.next(), first);
});

test('连续点击只打开一次，返回后可再次打开，迟到失败不影响新导航', t => {
  const { openPage } = require('../miniprogram/utils/navigation'), { readablePage } = require('../miniprogram/services/reading');
  const calls = []; global.wx = { getStorageSync: () => '', navigateTo: options => calls.push(options), showToast() {} }; t.after(() => delete global.wx);
  const p = { ...readablePage({}), data: {}, setData(patch) { Object.assign(this.data, patch); } };
  openPage(p, { url: '/first' }); openPage(p, { url: '/first' }); assert.equal(calls.length, 1);
  p.onShow(); openPage(p, { url: '/second' }); calls[0].fail(); openPage(p, { url: '/third' }); assert.equal(calls.length, 2);
  calls[1].fail(); openPage(p, { url: '/third' }); assert.equal(calls.length, 3);
});
test('核对页返回修改时，聊天记录仍进入记忆助手', t => {
  const { createRepository, setRepositoryFactory } = require('../miniprogram/services/repository'), { openRecord } = require('../miniprogram/utils/page');
  let state, route; const repo = createRepository({ getStorageSync: () => state || '', setStorageSync: (k, v) => { state = v; } }); repo.savePerson({ name: '示例人物' }); const r = repo.createGuidedRecord(); setRepositoryFactory(() => repo);
  global.wx = { navigateTo: options => { route = options.url; } }; t.after(() => { delete global.wx; setRepositoryFactory(null); });
  openRecord(r.id, 'text', {}); assert.equal(route, '/pages/guided/index?id=' + r.id);
});
