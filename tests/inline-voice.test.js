const { applyData } = require('./pageHarness');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createRepository, setRepositoryFactory } = require('../miniprogram/services/repository');
const { createRecorderService } = require('../miniprogram/services/audio');
const { validateSnapshot } = require('../cloudfunctions/lifeMuseum/snapshot');
const api = require('../miniprogram/services/apiClient');
const copy = x => JSON.parse(JSON.stringify(x));
const tick = () => new Promise(resolve => setImmediate(resolve));
function setup(t) {
  let saved, failStorage = false; const callbacks = {}, files = { saved: [], deleted: [] }, calls = { starts: [], stops: 0, transcribes: 0, guides: 0 };
  const storage = { getStorageSync: () => saved ? copy(saved) : '', setStorageSync(k, value) { if (failStorage) throw new Error('disk full'); saved = copy(value); } };
  const repo = createRepository(storage); repo.savePerson({ name: '示例人物' }); setRepositoryFactory(() => repo);
  const manager = { onStart(fn) { callbacks.start = fn; }, onStop(fn) { callbacks.stop = fn; }, onError(fn) { callbacks.error = fn; }, onInterruptionBegin(fn) { callbacks.interruption = fn; },
    start(options) { calls.starts.push(options); }, stop() { calls.stops++; } };
  const platform = { env: { USER_DATA_PATH: 'wxfile://user' }, getRecorderManager: () => manager, getFileSystemManager: () => ({ saveFile(options) { files.saved.push(options.filePath); options.success({ savedFilePath: options.filePath }); }, unlink(options) { files.deleted.push(options.filePath); } }) };
  const recorder = createRecorderService(platform, repo);
  global.wx = { getFileSystemManager: () => ({ access(options) { options.success(); } }), getPrivacySetting(options) { options.success({ needAuthorization: false }); }, authorize(options) { options.success(); }, enableAlertBeforeUnload() {}, disableAlertBeforeUnload() {}, hideKeyboard() {}, navigateTo(options) { this.route = options.url; } };
  let definition; global.Page = value => { definition = value; }; const path = require.resolve('../miniprogram/pages/guided/index'); delete require.cache[path]; require(path);
  const make = query => { const p = { ...definition, data: copy(definition.data), setData(patch) { applyData(this.data, patch); }, _inlineRecorder: recorder }; p.onLoad(query || {}); p.onShow(); return p; };
  const oldTranscribe = api.transcribe, oldGuide = api.guide;
  api.transcribe = () => { calls.transcribes++; return Object.assign(Promise.resolve({ text: '张老师常在大树下给我们讲题。' }), { abort() {} }); };
  api.guide = () => { calls.guides++; throw new Error('not enabled'); };
  const pages = []; const page = query => { const p = make(query); pages.push(p); return p; };
  t.after(() => { pages.forEach(p => p.cleanup()); setRepositoryFactory(null); api.transcribe = oldTranscribe; api.guide = oldGuide; delete global.wx; delete global.Page; });
  return { repo, storage, recorder, callbacks, files, calls, page, setFail(value) { failStorage = value; }, async stop() { callbacks.stop({ tempFilePath: 'wxfile://temporary', duration: 2200, fileSize: 8000 }); await tick(); await tick(); } };
}
const touch = value => ({ touches: [{ clientY: value }] });
async function record(h, p) { if (!p.data.voiceMode) p.voice(); await p.holdStart(touch(600)); h.callbacks.start(); }

test('聊天按住录音松手自动转写到输入框，确认发送前不入对话，原声与转写可追溯', async t => {
  const h = setup(t), p = h.page({ topic: 'school' }); await record(h, p);
  assert.equal(h.calls.starts[0].duration, 60000); assert.equal(p.data.voiceRecording, true); assert.equal(wx.route, undefined);
  p.holdEnd(); await h.stop();
  assert.equal(p.data.voiceMode, false); assert.equal(p.data.voiceBusy, false); assert.equal(p.data.draft, '张老师常在大树下给我们讲题。');
  let parent = h.repo.read().records.find(r => r.id === p._id), voice = h.repo.read().records.find(r => r.sourceType === 'voice');
  assert.equal(parent.currentText, ''); assert.equal(parent.guidance.messages.length, 1); assert.deepEqual(parent.guidance.draftSourceRecordIds, [voice.id]); assert.equal(h.calls.guides, 0);
  assert.equal(voice.originalTranscript, p.data.draft); assert.match(voice.audioPath, /wxfile:\/\/user\/life-/);
  p.editDraft({ detail: { value: '张老师常在树下给我们讲数学题。' } }); await p.send();
  parent = h.repo.read().records.find(r => r.id === p._id); assert.equal(parent.currentText, '张老师常在树下给我们讲数学题。'); assert.deepEqual(parent.guidance.messages[1].sourceRecordIds, [voice.id]);
  assert.equal(h.repo.read().records.find(r => r.id === voice.id).originalTranscript, '张老师常在大树下给我们讲题。');
  assert.equal(validateSnapshot(h.repo.read(), parent.personId).records.length, 2);
});
test('上滑取消和系统 touchcancel 不保存或转写，也不会留下空语音记录', async t => {
  const h = setup(t), p = h.page(); await record(h, p); p.holdMove(touch(500)); assert.equal(p.data.voiceCancel, true); p.holdEnd(); await h.stop();
  assert.equal(h.files.saved.length, 0); assert.equal(h.files.deleted.length, 1); assert.equal(h.calls.transcribes, 0); assert.equal(h.repo.read().records.length, 1);
  await record(h, p); p.holdCancel(); await h.stop(); assert.equal(h.calls.transcribes, 0); assert.equal(h.repo.read().records.length, 1);
});
test('手指回到原位置可以恢复提交，启动前松手不会迟到开始录音', async t => {
  const h = setup(t), p = h.page(); await record(h, p); p.holdMove(touch(500)); p.holdMove(touch(590)); assert.equal(p.data.voiceCancel, false); p.holdEnd(); await h.stop(); assert.equal(h.calls.transcribes, 1);
  let allowed; wx.authorize = options => { allowed = options.success; }; p.voice(); const pending = p.holdStart(touch(600)); await tick(); p.holdEnd(); allowed(); await pending;
  assert.equal(h.calls.starts.length, 1); assert.equal(p.data.voiceBusy, false);
});
test('麦克风拒绝、隐私未同意以及短录音不产生转写请求', async t => {
  const h = setup(t), p = h.page(); p.voice(); wx.authorize = options => options.fail({ errMsg: 'authorize:fail auth deny' }); await p.holdStart(touch(600));
  assert.equal(p.data.voiceNeedSettings, true); assert.equal(h.calls.starts.length, 0);
  wx.getPrivacySetting = options => options.success({ needAuthorization: true }); await p.holdStart(touch(600)); assert.equal(p.data.voicePrivacy, true); assert.equal(h.calls.starts.length, 0);
  p.agreeVoicePrivacy({ detail: { errMsg: 'agreePrivacyAuthorization:ok' } }); assert.equal(h.calls.starts.length, 0);
  wx.getPrivacySetting = options => options.success({ needAuthorization: false }); wx.authorize = options => options.success(); await p.holdStart(touch(600)); h.callbacks.start(); p.holdEnd(); h.callbacks.stop({ tempFilePath: 'temp', duration: 100, fileSize: 10 }); await tick();
  assert.equal(h.calls.transcribes, 0); assert.equal(h.repo.read().records.length, 1); assert.match(p.data.voiceError, /太短/);
});
test('断网转写失败保留原声，返回对话可以继续转写，不覆盖已有输入', async t => {
  const h = setup(t), p = h.page(); p.editDraft({ detail: { value: '我想补充：' } });
  api.transcribe = () => Object.assign(Promise.reject(new Error('offline')), { abort() {} }); await record(h, p); p.holdEnd(); await h.stop();
  assert.equal(p.data.draft, '我想补充：'); assert.ok(p.data.voicePending); const parentId = p._id, voiceId = p.data.voicePending.id; p.cleanup();
  const reopened = h.page({ id: parentId }); assert.equal(reopened.data.voicePending.id, voiceId);
  api.transcribe = () => Object.assign(Promise.resolve({ text: '树下有长椅。' }), { abort() {} }); await reopened.transcribeInline();
  assert.equal(reopened.data.draft, '我想补充：\n树下有长椅。'); assert.equal(h.repo.read().records.length, 2); assert.equal(reopened.data.voiceDraftCount, 1);
});
test('离开或被系统打断的录音保留原声，返回后主动转写；迟到结果不覆盖输入', async t => {
  const h = setup(t), p = h.page(); await record(h, p); h.callbacks.interruption(); await h.stop(); assert.equal(h.calls.transcribes, 0); assert.ok(p.data.voicePending);
  let finish; api.transcribe = () => Object.assign(new Promise(resolve => { finish = resolve; }), { abort() {} });
  const request = p.transcribeInline(); await tick(); p.cleanup(); finish({ text: '迟到的识别结果' }); await request;
  assert.equal(p.data.draft, ''); assert.equal(h.repo.read().records.find(r => r.sourceType === 'voice').originalTranscript, null);
  p.onShow(); assert.ok(p.data.voicePending);
});
test('多段语音与文字组合保存来源，重开恢复草稿后能发送，其他对话不能冒用原声', async t => {
  const h = setup(t), p = h.page(); p.editDraft({ detail: { value: '那时，' } }); await record(h, p); p.holdEnd(); await h.stop(); await record(h, p); p.holdEnd(); await h.stop();
  assert.equal(p.data.voiceDraftCount, 2); const draft = p.data.draft, parentId = p._id; p.cleanup(); const restored = h.page({ id: parentId });
  assert.equal(restored.data.draft, draft); assert.equal(restored.data.voiceDraftCount, 2); await restored.send();
  const state = h.repo.read(), parent = state.records.find(r => r.id === parentId), ids = parent.guidance.messages[1].sourceRecordIds;
  assert.equal(ids.length, 2); assert.equal(validateSnapshot(state, state.person.id).records.length, 3);
  const other = h.repo.createGuidedRecord('family'); assert.throws(() => h.repo.saveGuidedDraft(other.id, '冒用', ids), { code: 'STALE_INPUT' });
  const forged = h.repo.read(); forged.records.find(r => r.id === other.id).guidance.draftSourceRecordIds = ids; assert.throws(() => validateSnapshot(forged, forged.person.id), { code: 'INVALID_SNAPSHOT' });
});
test('保存失败可重试且不重复创建原声，转写超出输入上限时保留完整转写', async t => {
  const h = setup(t), p = h.page(); await record(h, p); h.setFail(true); p.holdEnd(); await h.stop();
  assert.equal(p.data.voiceRetryAudio, true); assert.equal(h.files.saved.length, 1); assert.equal(h.calls.transcribes, 0);
  h.setFail(false); p.retryInlineAudio(); await tick(); await tick(); assert.equal(h.files.saved.length, 1); assert.equal(h.calls.transcribes, 1); assert.equal(h.repo.read().records.length, 2);
  p.editDraft({ detail: { value: '字'.repeat(9999) } }); await record(h, p); p.holdEnd(); await h.stop();
  assert.equal(p.data.draft.length, 9999); assert.ok(p.data.voicePending); assert.equal(p.data.voicePending.transcribed, true); assert.match(p.data.voiceError, /上限/);
});
test('录音保存使用捕获的人物仓库，切换人物后不向新人物转写或填入文字', async t => {
  const h = setup(t), p = h.page(); await record(h, p); let otherState;
  const other = createRepository({ getStorageSync: () => otherState || '', setStorageSync(k, value) { otherState = value; } }); other.savePerson({ name: '另一位人物' }); setRepositoryFactory(() => other);
  p.holdEnd(); await h.stop(); assert.equal(h.repo.read().records.length, 2); assert.equal(other.read().records.length, 0); assert.equal(h.calls.transcribes, 0); assert.equal(p.data.draft, '');
});
test('录音启动回调尚未到达时取消也不转写；离页停止的原声可回来主动处理', async t => {
  const h = setup(t), p = h.page(); p.voice(); await p.holdStart(touch(600)); p.holdCancel(); h.callbacks.start(); await h.stop();
  assert.equal(h.files.saved.length, 0); assert.equal(h.calls.transcribes, 0);
  await record(h, p); const parentId = p._id; p.cleanup(); await h.stop();
  assert.equal(h.repo.read().records.length, 2); assert.equal(h.calls.transcribes, 0);
  const restored = h.page({ id: parentId }); assert.ok(restored.data.voicePending); await restored.transcribeInline(); assert.equal(h.calls.transcribes, 1);
});
test('原声保存失败离页后仍能找回待保存任务，重试后只保存一段原声', async t => {
  const h = setup(t), p = h.page(); await record(h, p); h.setFail(true); p.holdEnd(); await h.stop(); const parentId = p._id;
  p.cleanup(); h.setFail(false); const restored = h.page({ id: parentId }); assert.equal(restored.data.voiceRetryAudio, true);
  restored.retryInlineAudio(); await tick(); await tick(); assert.equal(restored.data.voiceDraftCount, 1); assert.equal(h.files.saved.length, 1); assert.equal(h.repo.read().records.length, 2);
});
test('首次系统授权结束后必须重新按住，避免权限弹窗吞掉松手事件而迟到录音', async t => {
  const h = setup(t), p = h.page(); p.voice(); let granted = false;
  wx.getSetting = options => options.success({ authSetting: { 'scope.record': granted } });
  wx.authorize = options => { granted = true; options.success(); };
  await p.holdStart(touch(600)); assert.equal(h.calls.starts.length, 0); assert.match(p.data.voiceHint, /重新按住/);
  await p.holdStart(touch(600)); assert.equal(h.calls.starts.length, 1); h.callbacks.start(); p.holdCancel(); await h.stop();
});
test('录音器返回隐私声明错误时保留准确原因，不误导用户反复打开麦克风设置', async t => {
  const h = setup(t), p = h.page(); await record(h, p); h.callbacks.error({ errno: 112 });
  assert.match(p.data.voiceError, /隐私声明/); assert.equal(p.data.voiceNeedSettings, false); assert.equal(p.data.voiceBusy, false); assert.equal(h.calls.transcribes, 0); assert.equal(h.repo.read().records.length, 1);
});

test('默认点击录音无需持续按住，再点结束才转写，文字核对后才能入对话', async t => {
  const h = setup(t), p = h.page({ input: 'voice' }); assert.equal(p.data.voiceMode, true); assert.equal(p.data.voiceControl, 'tap');
  await p.tapRecord(); h.callbacks.start(); assert.equal(p.data.voiceRecording, true);
  p.holdEnd(); p.holdMove(touch(100)); assert.equal(p.data.voiceRecording, true); assert.equal(h.calls.stops, 0);
  p.tapRecord(); assert.equal(h.calls.stops, 1); await h.stop();
  assert.equal(p.data.voiceBusy, false); assert.match(p.data.draft, /张老师/); assert.equal(p.data.answerCount, 0); assert.equal(h.calls.transcribes, 1);
  await p.send(); assert.equal(p.data.answerCount, 1); assert.equal(p.data.messages[1].sources.length, 1);
});
test('点击取消包括启动回调未到时都不保存原声或转写，重复点击不重复创建任务', async t => {
  const h = setup(t), p = h.page({ input: 'voice' });
  const first = p.tapRecord(); await p.tapRecord(); await first; assert.equal(h.calls.starts.length, 1);
  p.cancelInline(); h.callbacks.start(); await h.stop(); assert.equal(h.calls.transcribes, 0); assert.equal(h.files.saved.length, 0); assert.equal(h.repo.read().records.length, 1);
  await p.tapRecord(); h.callbacks.start(); p.cancelInline(); await h.stop(); assert.equal(h.calls.transcribes, 0); assert.equal(h.repo.read().records.length, 1);
});
test('点击方式首次授权不自动录音，取消待授权或离开后迟到授权不能启动', async t => {
  const h = setup(t), p = h.page({ input: 'voice' }); let allow; let granted = false;
  wx.getSetting = options => options.success({ authSetting: { 'scope.record': granted } });
  wx.authorize = options => { allow = () => { granted = true; options.success(); }; };
  const first = p.tapRecord(); await tick(); allow(); await first; assert.equal(h.calls.starts.length, 0); assert.match(p.data.voiceHint, /点击开始/);
  await p.tapRecord(); h.callbacks.start(); p.cleanup(); await h.stop(); assert.equal(h.calls.transcribes, 0); assert.equal(h.repo.read().records.length, 2);
  const other = h.page({ input: 'voice' }); granted = false; const second = other.tapRecord(); await tick(); other.cancelInline(); allow(); await second; assert.equal(h.calls.starts.length, 1); assert.equal(other.data.voiceBusy, false);
});

test('旧授权回调在重新打开后返回，不能清掉新录音的操作状态', async t => {
  const h = setup(t), p = h.page({ input: 'voice' }); let allow;
  wx.getSetting = options => options.success({ authSetting: {} }); wx.authorize = options => { allow = options.success; };
  const old = p.tapRecord(); await tick(); p.cleanup(); p.onShow();
  wx.getSetting = options => options.success({ authSetting: { 'scope.record': true } }); await p.tapRecord(); h.callbacks.start();
  allow(); await old; assert.equal(p.data.voiceBusy, true); assert.equal(p.data.voiceRecording, true); assert.equal(p._voiceHold.kind, 'tap'); assert.equal(h.calls.starts.length, 1);
  p.cancelInline(); await h.stop(); assert.equal(h.calls.transcribes, 0); assert.equal(h.repo.read().records.length, 1);
});

test('从记录页恢复指定旧原声，不会误转写同一对话更新的另一段原声', t => {
  const h = setup(t), parent = h.repo.createGuidedRecord('school'), first = h.repo.createRecord('voice', parent.id), second = h.repo.createRecord('voice', parent.id);
  h.repo.attachAudio(first.id, 'cloud://first', 2000); h.repo.attachAudio(second.id, 'cloud://second', 2000);
  const p = h.page({ id: parent.id, source: first.id }); assert.equal(p.data.voicePending.id, first.id);
  const other = h.repo.createGuidedRecord('family'), foreign = h.page({ id: other.id, source: first.id }); assert.equal(foreign.data.voicePending, null); assert.match(foreign.data.voiceError, /不属于/);
});

test('多于六段原声使用可浏览的来源页，避免原生菜单数量限制', t => {
  const h = setup(t), p = h.page(); const sources = [];
  for (let i = 0; i < 7; i++) { const v = h.repo.createRecord('voice', p._id); h.repo.attachAudio(v.id, 'cloud://source-' + i, 2000); h.repo.applyTranscript(v.id, '学校门口的大树。', 'cloud://source-' + i, v.inputVersion); sources.push(v.id); }
  h.repo.saveGuidedDraft(p._id, '学校门口的大树。', sources); p.reload(); wx.showActionSheet = () => assert.fail('不应打开超长菜单'); p.inlineSource(); assert.equal(wx.route, '/pages/record-detail/index?id=' + p._id + '&sources=1');
});
