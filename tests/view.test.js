const test = require('node:test'),
  assert = require('node:assert/strict');
const { updateView } = require('../miniprogram/utils/view');
const { applyData } = require('./pageHarness');
test('相同数据不跨渲染桥传输，新增消息仅发送新行并保持原有消息', () => {
  const rows = Array.from({ length: 50 }, (_, id) => ({ id, content: '记忆'.repeat(60) })),
    calls = [];
  const page = {
    data: { messages: rows, busy: false },
    setData(patch) {
      calls.push(patch);
      applyData(this.data, patch);
    }
  };
  updateView(page, { messages: JSON.parse(JSON.stringify(rows)), busy: false }, ['messages']);
  assert.equal(calls.length, 0);
  const appended = rows.concat({ id: 50, content: '新补充的一句' });
  const patch = updateView(page, { messages: appended }, ['messages']);
  assert.deepEqual(Object.keys(patch), ['messages[50]']);
  assert.equal(page.data.messages.length, 51);
  assert.equal(page.data.messages[0].content, rows[0].content);
  assert.ok(JSON.stringify(patch).length < JSON.stringify(appended).length / 50);
});
test('筛选、重排或缩短列表时整体替换，避免残留旧记录', () => {
  const page = {
    data: { records: [{ id: 1 }, { id: 2 }] },
    setData(patch) {
      applyData(this.data, patch);
    }
  };
  assert.deepEqual(updateView(page, { records: [{ id: 2 }] }, ['records']), { records: [{ id: 2 }] });
  updateView(page, { records: [{ id: 3 }, { id: 2 }] }, ['records']);
  assert.deepEqual(
    page.data.records.map((r) => r.id),
    [3, 2]
  );
});
