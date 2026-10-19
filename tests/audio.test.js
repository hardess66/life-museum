const test = require('node:test');
const assert = require('node:assert/strict');
const { createRecorderService } = require('../miniprogram/services/audio');
function harness(fail = false) {
  const callbacks = {}, saves = [], updates = []; let stopCalls = 0, attached;
  const manager = { start(options) { assert.equal(options.format, 'mp3'); assert.equal(options.duration, 180000); callbacks.start(); }, stop() { stopCalls++; }, onStart(fn) { callbacks.start = fn; }, onStop(fn) { callbacks.stop = fn; }, onError(fn) { callbacks.error = fn; }, onInterruptionBegin(fn) { callbacks.interruption = fn; } };
  const platform = { env: { USER_DATA_PATH: 'wxfile://user' }, getRecorderManager: () => manager, getFileSystemManager: () => ({ saveFile(options) { saves.push(options); options.success({ savedFilePath: options.filePath }); } }) };
  const repository = { attachAudio(id, path, duration) { if (fail) throw new Error('保存失败'); attached = { id, audioPath: path, audioDuration: duration }; return attached; } };
  const service = createRecorderService(platform, repository); const unsubscribe = service.subscribe('voice', s => updates.push(s));
  return { service, callbacks, saves, updates, unsubscribe, setFail(value) { fail = value; }, get attached() { return attached; }, get stopCalls() { return stopCalls; } };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
test('录音停止后先保存持久文件，再保存路径；离页退订不阻止持久化', async () => {
  const h = harness(); h.service.start('voice'); h.service.stop('voice', true); h.unsubscribe();
  const count = h.updates.length;
  h.callbacks.stop({ tempFilePath: 'wxfile://temp', duration: 3000, fileSize: 3000 }); await tick();
  assert.equal(h.saves.length, 1); assert.match(h.attached.audioPath, /wxfile:\/\/user\/life-/); assert.equal(h.updates.length, count); assert.equal(h.stopCalls, 1);
});
test('Storage 失败保留已保存文件，重试不重复移动临时文件', async () => {
  const h = harness(true); h.service.start('voice'); h.callbacks.stop({ tempFilePath: 'temp', duration: 2000, fileSize: 100 }); await tick();
  assert.equal(h.updates.at(-1).canRetryAudio, true); h.setFail(false); await h.service.retry('voice');
  assert.equal(h.saves.length, 1); assert.equal(h.attached.audioDuration, 2000);
});
test('空录音不建立音频，打断请求停止，重复停止回调不重复保存', async () => {
  const h = harness(); h.service.start('voice'); h.callbacks.interruption(); assert.equal(h.stopCalls, 1);
  h.callbacks.stop({ duration: 100, fileSize: 0 }); await tick(); assert.equal(h.saves.length, 0);
  h.service.start('voice'); h.callbacks.stop({ tempFilePath: 'temp', duration: 1000, fileSize: 100 }); h.callbacks.stop({ tempFilePath: 'temp', duration: 1000, fileSize: 100 }); await tick();
  assert.equal(h.saves.length, 1);
});

test('销毁后的播放器忽略迟到播放、结束与错误事件，不污染新页面', t => {
  const callbacks = {}, changes = [], errors = [];
  global.wx = { createInnerAudioContext: () => ({ onPlay(fn) { callbacks.play = fn; }, onStop(fn) { callbacks.stop = fn; }, onPause(fn) { callbacks.pause = fn; }, onEnded(fn) { callbacks.end = fn; }, onError(fn) { callbacks.error = fn; }, stop() { callbacks.stop(); }, destroy() {} }) }; t.after(() => delete global.wx);
  const player = require('../miniprogram/services/audio').createPlayer(value => changes.push(value), error => errors.push(error)); callbacks.play(); assert.deepEqual(changes, [true]); player.destroy(); callbacks.play(); callbacks.end(); callbacks.error(); assert.deepEqual(changes, [true]); assert.equal(errors.length, 0);
});
