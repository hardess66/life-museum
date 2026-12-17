const test = require('node:test');
const assert = require('node:assert/strict');
const { corpus, recommendations, shuffled } = require('../miniprogram/services/promptCorpus');
const { createRepository, emptyTime } = require('../miniprogram/services/repository');
const { nextInterview } = require('../miniprogram/services/guidance');
const { storyPhotoIds } = require('../miniprogram/services/storyLinks');
const { familyTimeline } = require('../miniprogram/services/museum');
const { validateGuideReply } = require('../cloudfunctions/lifeMuseum/ai/guide');
const { storyOwner } = require('../cloudfunctions/lifeMuseum/permissions');
const chatPage = require('../miniprogram/services/chatPage');
const api = require('../miniprogram/services/apiClient');
const { applyData } = require('./pageHarness');

function fixture() {
  let state;
  const repo = createRepository({ getStorageSync: () => state, setStorageSync: (_, s) => { state = s; } });
  const person = repo.savePerson({ name: '阿兰', birthYear: 1950 });
  const record = repo.createGuidedRecord(null, null, corpus[0]);
  return { repo, person, record };
}
function story(summary) {
  return { title: '毕业的夏天', summary, evidenceQuote: summary, time: emptyTime(),
    people: ['老师'], location: '学校', type: '求学', issues: [] };
}

test('推荐按未完讲述、北京时间当天、未读故事评论、无重复语料补满三项', () => {
  assert.ok(corpus.length >= 24);
  assert.deepEqual(require('../cloudfunctions/lifeMuseum/shared/services/promptCorpus').corpus, corpus);
  const options = {
    now: Date.parse('2026-01-01T16:00:00Z'), personId: 'p',
    records: [{ id: 'r', guidance: { draft: '' }, currentText: '毕业', updatedAt: 1 }],
    people: [{ id: 'p', name: '爸爸', birthDate: '1960-01-02' }, { id: 'hidden', permission: 'none', birthDate: '1940-01-02' }],
    comments: [{ id: 'c', kind: 'comment', personId: 'p', eventId: 's', title: '毕业', text: '记得那一天', authorName: '妈妈' }]
  };
  assert.deepEqual(recommendations(options).map(i => i.kind), ['resume', 'date', 'comment']);
  const trivial = recommendations({ ...options, records: [{ id: 'r2', guidance: { draft: '' }, currentText: '你好', updatedAt: 2 }] });
  assert.equal(trivial[0].text, '继续上次讲述：未讲完的往事');
  const dates = [{ id: 'a', personId: 'p', title: '结婚纪念日', date: '1970-01-02' }];
  assert.deepEqual(recommendations({ ...options, anniversaries: dates }).map(i => i.kind), ['resume', 'date', 'date']);
  assert.deepEqual(recommendations({ ...options, records: [], now: Date.parse('2026-01-01T15:59:59Z') }).map(i => i.kind), ['comment', 'topic', 'topic']);
  const rows = recommendations({ comments: [{ ...options.comments[0], read: true }], pool: shuffled() });
  assert.equal(new Set(rows.map(i => i.id)).size, 3);
  assert.ok(rows.every(i => i.kind === 'topic' && i.openingQuestionHint));
  const seniorOnly = new Set(['own_home', 'new_life', 'companion', 'career_pride', 'grandchild', 'retirement']);
  for (let i = 0; i < 20; i++) {
    const young = recommendations({ now: Date.parse('2026-06-01T00:00:00Z'), person: { id: 'y', birthYear: 2003 }, personId: 'y', pool: shuffled() });
    assert.ok(young.every(item => !seniorOnly.has(item.id) && !item.text.includes('您') && !item.openingQuestionHint.includes('您')));
    const unknownAge = recommendations({ now: Date.parse('2026-06-01T00:00:00Z'), person: { id: 'u' }, personId: 'u', pool: shuffled() });
    assert.ok(unknownAge.every(item => !seniorOnly.has(item.id)));
  }
  const elder = recommendations({ now: Date.parse('2026-06-01T00:00:00Z'), person: { id: 'e', birthYear: 1955 }, personId: 'e', pool: corpus.filter(c => c.id === 'retirement' || c.id === 'grandchild' || c.id === 'companion') });
  assert.deepEqual(elder.map(i => i.id), ['companion', 'grandchild', 'retirement']);
});

test('离线采访追问缺项、尊重记不清、支持重复补充，经同一张卡保存入馆和完成', async t => {
  const { repo, person, record } = fixture();
  global.wx = { getStorageSync: () => ({ smartFollowup: false }) };
  t.after(() => { delete global.wx; });
  repo.commit = async (method, ...args) => repo[method](...args);
  const definition = chatPage();
  const page = { ...definition, _repo: repo, _id: record.id, _active: true, _epoch: 0,
    _draftSources: [], data: { ...definition.data, person, canManageMemory: true },
    setData(patch) { applyData(this.data, patch); }, inputLinesChanged() {}, scrollLatest() {} };
  page.reload();
  assert.equal(page.data.emptyChat, false);
  assert.equal(page.data.messages[0].content, corpus[0].openingQuestionHint);
  const say = async text => { page.editDraft({ detail: { value: text } }); await page.send(); };
  await say('大约是1970年');
  assert.equal(page.data.stage, 'time_place');
  assert.match(page.data.messages.at(-1).content, /地方/);
  await say('地方记不清了');
  assert.equal(page.data.stage, 'event_people_relation');
  await say('我的老师来学校送我毕业。');
  assert.equal(page.data.stage, 'feeling');
  await say('当时又舍不得，又有些期待。');
  assert.equal(page.data.stage, 'supplement_confirm');
  page.supplement();
  await say('后来我们还有书信往来。');
  assert.equal(page.data.messages.at(-1).content, '还有没有要补充的？');
  t.mock.method(api, 'extract', async input => {
    assert.equal(repo.read().records[0].guidance.stage, 'organizing');
    return { inputVersion: input.inputVersion, events: [story(input.text)] };
  });
  await page.organize();
  assert.equal(page.data.stage, 'card_review');
  assert.equal(page.data.preview.candidates.length, 1);
  await page.confirmCard();
  assert.equal(page.data.stage, 'photo_prompt');
  page.selectComponent = () => ({ choose: async () => undefined });
  await page.addStoryPhotos();
  assert.equal(page.data.stage, 'photo_prompt');
  assert.equal(page.data.eventId, repo.read().events[0].id);
  page.completeStory();
  assert.equal(repo.read().records[0].guidance.stage, 'completed');
  assert.equal(page.data.celebrate, true);
});

test('已给出的时间地点不用再问，模型回复必须与要素覆盖一致', () => {
  const { record } = fixture();
  record.guidance.messages.push({ role: 'user', content: '1970年在武汉。' });
  assert.equal(nextInterview(record).stage, 'event_people_relation');
  const coverage = { time: 'mentioned', place: 'mentioned', event: 'mentioned', people: 'mentioned', relation: 'mentioned', feeling: 'missing' };
  assert.equal(validateGuideReply({ coverage, stage: 'feeling', question: '心里是什么滋味？' }, 'time_place').stage, 'feeling');
  assert.equal(validateGuideReply({ coverage, stage: 'event_people_relation', question: '那天之后呢？' }, 'time_place').stage, 'feeling');
  assert.throws(() => validateGuideReply({ coverage, stage: 'supplement_confirm', question: '还有吗？' }, 'time_place'));
});

test('AI 适配器按文件头识别图片与音频格式，并将静音 ASR 响应映射为 EMPTY_TRANSCRIPT', async t => {
  const { createAdapter, detectImageMime, detectAudioFormat } = require('../cloudfunctions/lifeMuseum/ai/adapters/qwen');
  assert.equal(detectImageMime(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), 'image/png');
  assert.equal(detectImageMime(Buffer.from('RIFF0000WEBP')), 'image/webp');
  assert.equal(detectImageMime(Buffer.from([255, 216, 255, 224])), 'image/jpeg');
  assert.equal(detectAudioFormat({ originalname: 'record.mp3', buffer: Buffer.from('RIFF0000WAVE') }), '.wav');
  assert.equal(detectAudioFormat({ originalname: 'record.mp3', buffer: Buffer.from([0, 0, 0, 24, 102, 116, 121, 112, 77, 52, 65, 32]) }), '.m4a');
  assert.equal(detectAudioFormat({ originalname: 'record.mp3', buffer: Buffer.from([0xff, 0xf3, 0x48, 0xc0]) }), '.mp3');

  const origFetch = global.fetch;
  t.after(() => { global.fetch = origFetch; });
  global.fetch = async () => ({
    ok: false,
    status: 400,
    async json() { return { code: 'CLIENT_ERROR', message: 'ASR_RESPONSE_HAVE_NO_WORDS' }; }
  });
  const adapter = createAdapter({ AI_API_KEY: 'test-key', AI_ASR_MODEL: 'qwen-audio-3.1-asr-flash' });
  await assert.rejects(
    () => adapter.transcribeAudio({ originalname: 'record.mp3', buffer: Buffer.from([0xff, 0xf3, 0x48, 0xc0]) }),
    err => err && err.code === 'EMPTY_TRANSCRIPT' && err.status === 422
  );
});

test('同一旧记录的不同故事独立限四张，移除后可以补图', () => {
  const { repo, record } = fixture();
  const r = repo.appendGuidedAnswer(record.id, '毕业那天我搬家了。', 1);
  const b = repo.storeBatch(r.id, r.inputVersion, r.currentText, [story(r.currentText), story(r.currentText)]);
  const [a, other] = repo.confirmBatch(b.id);
  const attach = (n, e) => repo.attachPhoto(r.id, { assetId: 'asset_' + n, fileID: 'cloud://photo' + n }, { eventId: e.id });
  for (let i = 0; i < 4; i++) attach(i, a);
  assert.throws(() => attach(4, a), /4 张/);
  attach(5, other);
  repo.removeStoryPhoto(a.id, 'asset_1');
  attach(4, a);
  const state = repo.read();
  assert.deepEqual(storyPhotoIds(state, state.events[0]), ['asset_0', 'asset_2', 'asset_3', 'asset_4']);
  assert.deepEqual(storyPhotoIds(state, state.events[1]), ['asset_5']);
  assert.throws(() => repo.attachPhoto(r.id, { assetId: 'asset_extra', fileID: 'cloud://extra' }), /故事详情/);
});

test('家人时间线跨档案按月日排序，保留归属、年龄和未定年份组', () => {
  const archive = (id, month) => ({ person: { id, name: id, birthYear: 1960 }, batches: [], records: [], events: [
    { id: 'e', status: 'confirmed', people: ['老师'], time: { ...emptyTime(), raw: '1980年', startYear: 1980, precision: 'month', month } },
    { id: 'u', status: 'confirmed', time: emptyTime() }, { id: 'w', status: 'withdrawn', time: emptyTime() }
  ] });
  const rows = familyTimeline([archive('乙', 8), archive('甲', 1)]);
  assert.deepEqual(rows.map(r => r.key), ['甲/e', '乙/e', '乙/u', '甲/u']);
  assert.deepEqual(rows.map(r => r.heading), ['1980 年代', '', '年份待补充', '']);
  assert.equal(rows[0].age, '20 岁');
  assert.equal(rows[0].people, '老师');
  assert.deepEqual(rows[0].peopleList, ['老师']);
  assert.equal(rows[0].datePrimary, '1月');
  assert.equal(rows[0].dateSecondary, '1980年');
  assert.equal(rows[0].firstInGroup, true);
  assert.equal(rows[1].lastInGroup, true);
});

test('认领本人能管理故事，已由他人认领的档案不能代其分享', () => {
  const head = { id: 'p', claimedBy: 'subject', ownerId: 'manager' };
  assert.equal(storyOwner({ personId: 'p' }, head, 'subject'), true);
  assert.equal(storyOwner({ role: 'owner' }, head, 'manager'), false);
  assert.equal(storyOwner({ role: 'member' }, { ...head, claimedBy: null }, 'manager'), true);
});
