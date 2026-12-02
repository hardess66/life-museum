const test = require('node:test');
const assert = require('node:assert/strict');
const { storyActions, recording } = require('../cloudfunctions/lifeMuseum/storyFeedback');
const { permissionFor } = require('../cloudfunctions/lifeMuseum/permissions');
const { timeline, featured } = require('../miniprogram/services/museum');
function setup() {
  const docs = new Map(),
    id = (prefix, s) => prefix + '_' + s;
  const store = {
    async get(c, k) {
      return docs.get(c + '/' + k) || null;
    },
    async set(c, k, v) {
      docs.set(c + '/' + k, v);
    },
    async all(c, where) {
      return [...docs]
        .filter(([k, v]) => k.startsWith(c + '/') && Object.entries(where).every(([f, a]) => v[f] === a))
        .map(([, v]) => v);
    },
    async remove(c, k) { docs.delete(c + '/' + k); },
    async transaction(fn) {
      return fn(store);
    }
  };
  const head = { id: 'p', familyId: 'f', ownerId: 'owner', revision: 1, person: { name: '爷爷' } };
  store.set('people', 'p', head);
  store.set('families', 'f', { id: 'f' });
  for (const u of ['viewer', 'owner']) {
    store.set('users', u, { nickname: u, familyIds: ['f'] });
    store.set('memberships', id('membership', 'f:' + u), {
      familyId: 'f',
      userId: u,
      role: u === 'owner' ? 'owner' : 'member',
      grants: { p: 'view' }
    });
  }
  const state = { records: [], batches: [], events: [{ id: 'e', status: 'confirmed', title: '回忆', summary: '第一天', time: {} }] };
  const access = async (u, p) => {
    const m = await store.get('memberships', id('membership', 'f:' + u)),
      perm = permissionFor(m, head, u);
    if (p !== 'p' || perm === 'none') throw Object.assign(new Error('forbidden'), { code: 'FORBIDDEN' });
    return { head, member: { ...m, permission: perm } };
  };
  const feedback = storyActions({
    store,
    access,
    id,
    validId: (s) => !!s,
    stateFor: async () => state,
    media: {}
  });
  return { ...feedback, state, store, target: { personId: 'p', eventId: 'e' } };
}
test('a viewer can reply once, retry a send, like and delete their own comment', async () => {
  const { actions: a, target: t, commentNotifications } = setup();
  const send = (u, key, parentId) => a.addComment(u, { ...t, requestId: key, text: '好故事', parentId });
  const { id } = await send('viewer', '1');
  assert.equal((await send('viewer', '1')).id, id);
  const reply = await send('owner', '2', id);
  await assert.rejects(send('viewer', '3', reply.id), { code: 'VALIDATION_ERROR' });
  await assert.rejects(a.deleteComment('viewer', { ...t, action: 'deleteComment', commentId: reply.id }), {
    code: 'FORBIDDEN'
  });
  const like = () => a.likeComment('viewer', { ...t, commentId: reply.id, liked: true });
  await like();
  await like();
  const rows = (await a.commentList('owner', t)).comments;
  assert.equal(rows.length, 2);
  assert.equal(rows.find((r) => r.id === reply.id).likeCount, 1);
  assert.equal((await commentNotifications('owner'))[0].id, id);
  await a.deleteComment('viewer', { ...t, action: 'deleteComment', commentId: id });
  assert.equal((await commentNotifications('owner')).length, 0);
  assert.equal((await a.museumFeedback('owner', t)).counts.e.count, 1);
});
test('share links require active permission and confirmed story; revocation and expiry apply', async () => {
  const { actions: a, target: t, state, store } = setup();
  await assert.rejects(a.makeShare('viewer', { ...t, requestId: '1' }), { code: 'FORBIDDEN' });
  const { token } = await a.makeShare('owner', { ...t, requestId: '1' });
  assert.deepEqual(await a.resolveShare('owner', { token }), { ...t, familyId: 'f' });
  await assert.rejects(a.resolveShare('stranger', { token }), { code: 'FORBIDDEN' });
  state.events[0].status = 'withdrawn';
  await assert.rejects(a.resolveShare('owner', { token }), { code: 'NOT_FOUND' });
  state.events[0].status = 'confirmed';
  const row = await store.get('shares', token);
  await store.set('shares', token, { ...row, expiresAt: 1 });
  await assert.rejects(a.resolveShare('owner', { token }), { code: 'NOT_FOUND' });
  await store.set('shares', token, row);
  await a.revokeShare('owner', { token });
  await assert.rejects(a.resolveShare('owner', { token }), { code: 'NOT_FOUND' });
});
test('voice duration is calculated from MPEG frames', () => {
  const frame = Buffer.alloc(216);
  frame.set([0xff, 0xf3, 0x68, 0xc0]);
  assert.equal(recording(Buffer.concat(Array(28).fill(frame)).toString('base64')).seconds, 2);
  assert.throws(() => recording(Buffer.concat(Array(1670).fill(frame)).toString('base64')), {
    code: 'INVALID_AUDIO'
  });
  assert.throws(() => recording('AAAA'), { code: 'INVALID_AUDIO' });
});
test('birthday rolls into next year; dated cards precede unknown dates', () => {
  const feature = featured(
    [{ id: 'p', name: '妈妈', person: { birthDate: '1960-01-01' } }],
    [],
    [],
    new Date(2025, 11, 30)
  );
  assert.match(feature.title, /66 岁生日/);
  const event = {
    status: 'confirmed',
    title: '往事',
    summary: '摘要',
    time: { startYear: 1980, precision: 'year', raw: '1980年' }
  };
  const rows = timeline({
    person: { birthYear: '1960' },
    records: [],
    events: [
      { ...event, id: 'b', time: { startYear: null, precision: 'unknown', raw: '' } },
      { ...event, id: 'a' }
    ]
  });
  assert.deepEqual(
    rows.map((r) => r.id),
    ['a', 'b']
  );
  assert.equal(rows[0].age, '20 岁');
});

test('new story notification is per publication, read per family member, filtered on withdrawal or loss of access', async () => {
  const { newStoryNotices, storyNotifications, readStoryNotice, state, store, actions } = setup();
  const head = await store.get('people', 'p');
  const rows = await newStoryNotices(head, 'owner', { events: [] }, state);
  assert.equal(rows.length, 1);
  await store.set('storyNotices', rows[0].id, rows[0]);
  await store.set('storyNotices', rows[0].id, rows[0]);
  assert.equal((await storyNotifications('owner')).length, 0);
  assert.equal((await storyNotifications('viewer')).length, 1);
  await readStoryNotice('viewer', rows[0]);
  assert.equal((await storyNotifications('viewer'))[0].read, true);
  assert.equal((await newStoryNotices(head, 'owner', state, state)).length, 0);
  state.events[0].status = 'withdrawn';
  assert.equal((await storyNotifications('viewer')).length, 0);
  await assert.rejects(actions.storyNoticeResolve('viewer', { id: rows[0].id }), { code: 'NOT_FOUND' });
  state.events[0].status = 'confirmed';
  await store.set('memberships', 'membership_f:viewer', {
    familyId: 'f',
    userId: 'viewer',
    role: 'member',
    grants: {}
  });
  assert.equal((await storyNotifications('viewer')).length, 0);
});
test('anniversary creation validates date, requires management rights, can retry and delete', async () => {
  const { actions: a, store } = setup();
  const patch = { personId: 'p', title: '结婚纪念日', date: '1995-11-28', requestId: 'ann-1' };
  await assert.rejects(a.setAnniversary('viewer', patch), { code: 'FORBIDDEN' });
  await assert.rejects(a.setAnniversary('owner', { ...patch, date: '1995-02-30' }), {
    code: 'VALIDATION_ERROR'
  });
  await a.setAnniversary('owner', patch);
  await a.setAnniversary('owner', patch);
  const dates = (await store.get('families', 'f')).anniversaries;
  assert.equal(dates.length, 1);
  assert.equal(
    featured([{ id: 'p', name: '妈妈' }], dates, [], new Date(2026, 10, 26)).title,
    '11 月 28 日是结婚纪念日'
  );
  await a.setAnniversary('owner', { personId: 'p', remove: true, requestId: dates[0].id });
  assert.equal((await store.get('families', 'f')).anniversaries.length, 0);
});

test('link shares expose only the live story; story likes are idempotent and purged', async () => {
  const { actions: a, target: t, state, purgeEvents, store } = setup();
  await assert.rejects(a.likeStory('stranger', { ...t, liked: true }), { code: 'FORBIDDEN' });
  await a.likeStory('viewer', { ...t, liked: true });
  await a.likeStory('viewer', { ...t, liked: true });
  assert.deepEqual((await a.commentList('viewer', t)).likeNames, ['viewer']);
  const feedback = (await a.museumFeedback('owner', t)).counts.e;
  assert.equal(feedback.likeCount, 1);
  assert.equal(feedback.liked, false);
  await a.likeStory('viewer', { ...t, liked: false });
  assert.equal((await a.commentList('viewer', t)).likeCount, 0);
  await a.likeStory('viewer', { ...t, liked: true });
  const { token } = await a.makeShare('owner', { ...t, requestId: 'public', scope: 'link' });
  const resolved = await a.resolveShare('stranger', { token });
  assert.deepEqual(Object.keys(resolved), ['shared']);
  assert.equal(resolved.shared.title, state.events[0].title);
  assert.equal(resolved.shared.recordId, undefined);
  await a.revokeShare('owner', { token });
  await assert.rejects(a.resolveShare('stranger', { token }), { code: 'NOT_FOUND' });
  await purgeEvents(t.personId, [t.eventId]);
  assert.deepEqual(await store.all('storyLikes', t), []);
});
