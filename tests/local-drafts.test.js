const test = require('node:test');
const assert = require('node:assert/strict');
const { createSyncEngine } = require('../miniprogram/services/syncEngine');
const { initial } = require('../miniprogram/services/repository');
const { applyOperation } = require('../miniprogram/services/operations');

test('输入草稿跨重启保留，提交时才发送正文，同版本确认无需下载分片', async (t) => {
  const person = { id: 'person_example', name: '测试' };
  let revision = 0,
    state = { ...initial(), person },
    journal;
  const methods = [];
  const context = { userId: 'user_example', personId: person.id, person };
  const vault = {
    read: () => journal && structuredClone(journal),
    write: (_, v) => {
      journal = structuredClone(v);
    }
  };
  const manifest = () => ({ revision, person, chunks: revision ? ['some-chunk'] : [] });
  async function remote(action, data) {
    if (action === 'manifest') return { manifest: manifest() };
    assert.equal(action, 'mutate');
    assert.equal(data.baseRevision, revision++);
    methods.push(data.operation.method);
    state = applyOperation(state, data.operation).state;
    return { manifest: manifest(), appliedRevision: revision, replayVersion: 1 };
  }
  function start() {
    const engine = createSyncEngine({ context, vault, remote });
    t.after(() => engine.dispose());
    return engine;
  }
  let engine = start();
  const r = engine.createGuidedRecord();
  const plain = engine.createRecord('text');
  engine.saveRecord(plain.id, { title: '草稿', currentText: '未提交的文字' }, false);
  engine.saveGuidedDraft(r.id, '我的回答', []);
  await engine.sync();
  engine.dispose();
  assert.deepEqual(methods, ['createGuidedRecord', 'createRecord']);
  engine = start();
  const restored = engine.read().records;
  assert.equal(restored.find((x) => x.id === r.id).guidance.draft, '我的回答');
  assert.equal(restored.find((x) => x.id === plain.id).currentText, '未提交的文字');
  engine.appendGuidedAnswer(r.id, '我的回答', 1, [], '今天的问题');
  engine.saveRecord(plain.id, { title: '草稿', currentText: '正式文字' }, true);
  await engine.sync();
  assert.deepEqual(engine.read(), state);
  assert.equal(state.records.find((x) => x.id === r.id).guidance.messages[0].content, '今天的问题');
});
