const test = require('node:test');
const assert = require('node:assert/strict');
const { recordPermissionError } = require('../miniprogram/services/recordPermission');
const { createRepository, setRepositoryFactory } = require('../miniprogram/services/repository');
let definition;
global.Page = page => { definition = page; };
require('../miniprogram/pages/voice/index');
delete global.Page;
function page(t, privacy, authorization) {
  let starts = 0, requests = 0;
  let state; const repo = createRepository({ getStorageSync: () => state || '', setStorageSync: (k, v) => { state = v; } }); repo.savePerson({ name: '示例人物' }); const record = repo.createRecord('voice'); setRepositoryFactory(() => repo);
  global.wx = {
    getPrivacySetting(options) { options.success(privacy || { needAuthorization: false }); },
    authorize(options) { requests++; if (authorization) options.fail(authorization); else options.success({ errMsg: 'authorize:ok' }); }
  };
  t.after(() => { delete global.wx; setRepositoryFactory(null); });
  const p = { ...definition, data: { ...definition.data, record, person: repo.read().person }, _id: record.id, _repo: repo, _active: true, _recorder: { start() { starts++; }, stop() {} }, setData(patch) { Object.assign(this.data, patch); } };
  return { p, repo, starts: () => starts, requests: () => requests };
}
test('未声明麦克风用途不能误报用户拒绝，也不引导打开无效的权限开关', async t => {
  for (const error of [{ errno: 112 }, { errMsg: 'authorize:fail api scope is not declared in the privacy agreement' }, { errMsg: 'authorize:fail appid privacy api banned' }]) {
    const h = page(t, null, error); await h.p.begin();
    assert.match(h.p.data.audioError, /隐私声明/); assert.equal(h.p.data.needSettings, false); assert.equal(h.starts(), 0); assert.equal(h.p.data.authorizing, false);
  }
});
test('用户拒绝麦克风授权时提供设置入口，已授权时才能开始录音', async t => {
  const denied = page(t, null, { errMsg: 'authorize:fail auth deny' }); await denied.p.begin();
  assert.equal(denied.p.data.needSettings, true); assert.equal(denied.starts(), 0);
  const allowed = page(t); await allowed.p.begin(); assert.equal(allowed.starts(), 1);
});
test('未同意隐私时暂停麦克风申请，同意事件失败不能启动录音', async t => {
  const h = page(t, { needAuthorization: true, privacyContractName: '隐私保护指引' }); await h.p.begin();
  assert.equal(h.p.data.showPrivacy, true); assert.equal(h.requests(), 0);
  await h.p.agreePrivacy({ detail: { errMsg: 'agreePrivacyAuthorization:fail cancel' } });
  assert.equal(h.starts(), 0); assert.equal(h.requests(), 0); assert.equal(h.p.data.showPrivacy, true);
});
test('未知授权故障不会被归为用户拒绝，隐私未同意有独立说明', () => {
  assert.equal(recordPermissionError({ errMsg: 'authorize:fail system unavailable' }).code, 'RECORD_AUTH_FAILED');
  assert.equal(recordPermissionError({ errMsg: 'authorize:fail privacy permission is not authorized' }).code, 'RECORD_PRIVACY_DENIED');
});

test('完整录音页返回后的旧授权不能开始录音或清掉新授权状态', async t => {
  const h = page(t), callbacks = []; wx.authorize = options => callbacks.push(options.success);
  const old = h.p.begin(); await new Promise(setImmediate); h.p.cleanupVoice(); h.p._active = true;
  const current = h.p.begin(); await new Promise(setImmediate); callbacks[0](); await old; assert.equal(h.starts(), 0); assert.equal(h.p.data.authorizing, true);
  callbacks[1](); await current; assert.equal(h.starts(), 1); assert.equal(h.p.data.authorizing, false);
});
test('完整录音页旧转写结果不能覆盖重新发起的转写，也不清掉新请求', async t => {
  const h = page(t), api = require('../miniprogram/services/apiClient'), original = api.transcribe, pending = [];
  h.p.data.record = h.repo.attachAudio(h.p._id, 'cloud://source', 2000);
  api.transcribe = () => { let resolve; const request = Object.assign(new Promise(done => { resolve = done; }), { abort() {} }); pending.push({ request, resolve }); return request; }; t.after(() => { api.transcribe = original; });
  const old = h.p.transcribe(); await new Promise(setImmediate); h.p.cleanupVoice(); h.p._active = true; const current = h.p.transcribe(); await new Promise(setImmediate);
  pending[0].resolve({ text: '旧的转写' }); await old; assert.equal(h.p.data.transcribing, true); assert.equal(h.p._transcription, pending[1].request); assert.equal(h.repo.read().records[0].originalTranscript, null);
  pending[1].resolve({ text: '重新识别的文字' }); await current; assert.equal(h.repo.read().records[0].originalTranscript, '重新识别的文字'); assert.equal(h.p.data.transcribing, false);
});
