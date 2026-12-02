const test = require('node:test');
const assert = require('node:assert/strict');
const chatPage = require('../miniprogram/services/chatPage');
const { applyData } = require('./pageHarness');
const { createRepository, emptyTime } = require('../miniprogram/services/repository');
const { storyPhotoIds } = require('../miniprogram/services/storyLinks');
const { editableFields } = require('../miniprogram/services/storyRevision');
const { namedSegment, organizeRequest } = require('../miniprogram/services/chatStoryCard');
const api = require('../miniprogram/services/apiClient');
const { createService, id } = require('../cloudfunctions/lifeMuseum/service');
const { validateSnapshot } = require('../cloudfunctions/lifeMuseum/snapshot');

function fixture() {
  let state;
  const repo = createRepository({
    getStorageSync: () => state,
    setStorageSync: (_, next) => {
      state = next;
    }
  });
  const person = repo.savePerson({ name: '周叔' });
  const record = repo.createGuidedRecord();
  const text = '我1985年进厂。后来我们搬家了。';
  repo.appendGuidedAnswer(record.id, text, record.guidance.version);
  const events = ['第一次进厂', '搬家'].map((title, index) => {
    const summary = text.split('。')[index] + '。';
    return {
      title,
      type: '日常',
      time: emptyTime(),
      summary,
      evidenceQuote: summary,
      people: [],
      location: null,
      issues: []
    };
  });
  return { repo, person, record, events };
}
function cloudFixture(repo, person) {
  const context = { OPENID: 'test-owner', APPID: 'test-app' };
  const userId = id('user', context.APPID + ':' + context.OPENID);
  const docs = new Map();
  const put = (collection, key, value) => docs.set(collection + '/' + key, value);
  put('users', userId, { phoneVerifiedAt: 1 });
  put('families', 'family_test', {});
  put('memberships', id('membership', 'family_test:' + userId), { role: 'owner' });
  const head = { id: person.id, ownerId: userId, familyId: 'family_test', chunks: ['current'] };
  put('people', person.id, head);
  const store = {
    get: async (c, k) => (c === 'chunks' ? { text: JSON.stringify(repo.read()) } : docs.get(c + '/' + k)),
    set: put,
    remove: (c, k) => docs.delete(c + '/' + k),
    transaction: (fn) => fn(store)
  };
  const service = createService(
    store,
    {},
    {
      revise: async (input) => {
        assert.equal(input.draftStory, true);
        return { clarification: '', edits: [{ field: 'summary', before: '1985', after: '1986' }] };
      }
    }
  );
  return {
    head,
    send: (data) => service.handle(context, { personId: person.id, action: 'reviseCard', ...data })
  };
}
test('旧版多段草稿仍可修改、配图并入馆', async (t) => {
  const { repo, record, person, events } = fixture();
  const cloud = cloudFixture(repo, person);
  const original = repo.read().records[0];
  repo.storeBatch(record.id, original.inputVersion, original.currentText, events);
  t.mock.method(api, 'reviseCard', (data) => cloud.send(data));
  global.wx = { hideKeyboard() {} };
  t.after(() => {
    delete global.wx;
  });
  const definition = chatPage();
  repo.commit = async (method, ...args) => repo[method](...args);
  const page = {
    ...definition,
    _repo: repo,
    _id: record.id,
    _personId: person.id,
    _epoch: 0,
    _active: true,
    data: { ...definition.data, person, canManageMemory: true },
    setData(patch) {
      applyData(this.data, patch);
    },
    inputLinesChanged() {},
    scrollLatest() {}
  };
  page.reload();
  const send = async (draft) => {
    page.editDraft({ detail: { value: draft } });
    await page.send();
  };
  const tap = (id) => ({ currentTarget: { dataset: { id } } });
  assert.equal(page.data.preview.candidates.length, 2);
  assert.equal(repo.read().records[0].currentText, '我1985年进厂。后来我们搬家了。');
  const batchId = page.data.preview.id,
    [factory, move] = page.data.preview.candidates;
  page.editSegment(tap(move.id));
  page.changeSegment({ detail: { value: { ...move, summary: '后来我们搬进了新家。' } } });
  page.finishSegment();
  await send('把1985年改成1986年');
  assert.equal(page.data.error, '');
  assert.equal(page.data.preview.id, batchId);
  assert.match(page.data.preview.candidates[0].summary, /1986/);
  assert.equal(page.data.preview.candidates[1].summary, '后来我们搬进了新家。');
  page.selectComponent = (selector) => ({
    choose: async (target) => {
      assert.equal(selector, '#photos-' + move.id);
      repo.attachPhoto(record.id, { assetId: 'asset_move', fileID: 'cloud://example/photo' }, target);
      page.photosChanged();
      return ['asset_move'];
    }
  });
  await send('给搬家那段加张照片');
  await send('这是当时的新家');
  assert.equal(repo.read().records[0].photos[0].caption, '这是当时的新家');
  page.reload();
  await page.confirmCard();
  assert.equal(page.data.error, '');
  assert.equal(page.data.preview.confirmed, true);
  const state = repo.read();
  validateSnapshot(state, person.id);
  assert.deepEqual(
    state.events.map((e) => storyPhotoIds(state, e)),
    [[], ['asset_move']]
  );
  assert.equal(state.batches.length, 1);
  await assert.rejects(
    cloud.send({ recordId: record.id, batchId, candidateId: factory.id, instruction: '改年份' }),
    { code: 'STALE_INPUT' }
  );
});
test('过期的修改和跨记录的照片都不能改写草稿；无法唯一定位时让用户选择', async () => {
  const { repo, record, person, events } = fixture();
  const r = repo.read().records[0];
  const batch = repo.storeBatch(record.id, r.inputVersion, r.currentText, events);
  const [a, b] = batch.candidates,
    target = { batchId: batch.id, candidateId: a.id };
  assert.equal(namedSegment([a, b], '改一下年份'), null);
  assert.equal(namedSegment([a, b], '第二段改一下'), b);
  assert.equal(organizeRequest.test('我在厂里帮忙整理仓库'), false);
  const before = editableFields(a);
  repo.saveCandidates(batch.id, [{ ...a, summary: '我刚刚改过。' }, b]);
  const state = repo.read();
  assert.throws(
    () =>
      repo.appendGuidedAnswer(r.id, '改年份', r.guidance.version, [], null, null, {
        ...target,
        before,
        fields: before
      }),
    { code: 'STALE_INPUT' }
  );
  assert.deepEqual(repo.read(), state);
  const other = repo.createGuidedRecord();
  assert.throws(
    () => repo.attachPhoto(other.id, { assetId: 'asset_wrong', fileID: 'cloud://wrong' }, target),
    { code: 'STALE_INPUT' }
  );
  const cloud = cloudFixture(repo, person);
  cloud.head.ownerId = 'other-user';
  await assert.rejects(cloud.send({ recordId: r.id, ...target, instruction: '改年份' }), {
    code: 'FORBIDDEN'
  });
});

test('云端在写入前拒绝代他人编辑、补图、移图和替换旧故事', async () => {
  const { repo, person, record, events } = fixture();
  const r = repo.read().records[0];
  const b = repo.storeBatch(record.id, r.inputVersion, r.currentText, events);
  const [event] = repo.confirmBatch(b.id);
  const cloud = cloudFixture(repo, person);
  cloud.head.claimedBy = 'another-member';
  for (const [method, args] of [
    ['updateEvent', [event.id, { title: '修改' }]], ['removeStoryPhoto', [event.id, 'asset_x']],
    ['attachPhoto', [record.id, {}, { eventId: event.id }]], ['confirmBatch', [b.id, true]]
  ]) {
    await assert.rejects(cloud.send({ action: 'mutate', operation: { id: 'operation_' + method, method, args } }), { code: 'FORBIDDEN' });
  }
});
