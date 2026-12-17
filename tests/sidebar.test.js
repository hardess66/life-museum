const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = require('../miniprogram/app.json');
const chat = require('../miniprogram/services/chatPage');

test('侧边栏收口为统一家族入口，历史对话和人物页都使用普通页面路由', (t) => {
  const view = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/life/index.wxml'), 'utf8');
  assert.equal(app.tabBar, undefined);
  assert.match(view, /bindtap="openSidebar"/);
  assert.match(view, /bindtap="openPersonSwitcher"/);
  const entries = Array.from(view.matchAll(/data-page="([^"]+)" bindtap="sidebarPage"/g), (m) => m[1]);
  assert.deepEqual(entries, ['museum', 'relations', 'records', 'mine', 'family']);
  const pages = chat(),
    opened = [];
  global.wx = { navigateTo: ({ url }) => opened.push(url), hideKeyboard() {} };
  t.after(() => {
    delete global.wx;
  });
  const page = {
    ...pages,
    data: { ...pages.data },
    setData(patch) {
      Object.assign(this.data, patch);
    },
    _repo: { read: () => ({ person: { name: '测试' }, records: [] }) }
  };
  page.openSidebar();
  assert.equal(page.data.sidebarOpen, true);
  for (const entry of entries) {
    page._navigationToken = null;
    page.sidebarPage({ currentTarget: { dataset: { page: entry } } });
    assert.equal(opened.at(-1), '/pages/' + entry + '/index');
    assert.equal(page.data.sidebarOpen, false);
  }
  assert.match(view, /bindtap="openHistory"/);
});
