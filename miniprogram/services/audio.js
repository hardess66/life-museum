const { getRepository } = require('./repository');
const { recordPermissionError } = require('./recordPermission');
function exists(path) { if (String(path).startsWith('cloud://')) return Promise.resolve(); return new Promise((resolve, reject) => wx.getFileSystemManager().access({ path, success: resolve, fail: () => { try { const journal = require('./account').getRepository().journal(); if (journal.state.records.some(r => journal.localAudio[r.id] === path && String(r.audioPath).startsWith('cloud://'))) { resolve(); return; } } catch (e) {} reject(new Error('原声文件不可用，可能已被清理。文字和节点仍保留')); } })); }
function createPlayer(onState, onError) {
  const player = wx.createInnerAudioContext();
  let disposed = false;
  const state = playing => { if (!disposed) onState(playing); };
  player.onPlay(() => state(true)); player.onStop(() => state(false)); player.onPause(() => state(false)); player.onEnded(() => state(false));
  player.onError(() => { if (!disposed) { onState(false); onError(new Error('原声播放失败，请确认文件仍在本机并重试')); } });
  return { async play(path, personId) { if (disposed) return; const playable = await require('./media').resolve(path, personId); if (!playable.startsWith('https://')) await exists(playable); if (disposed) return; player.src = playable; player.play(); }, stop() { if (!disposed) player.stop(); }, destroy() { if (disposed) return; disposed = true; player.stop(); player.destroy(); } };
}
// RecorderManager 官方接口没有 offStart/offStop。进程内仅注册一次，页面通过订阅/退订解除引用。
// 停止后的持久化由服务接管，即使页面已卸载也能完成，避免回调写入已销毁页面。
function createRecorderService(platform, repository) {
  const manager = platform.getRecorderManager();
  const listeners = new Map(), states = new Map(), pending = new Map();
  let job = null, ticker = null;
  function emit(id, patch) { const s = Object.assign({}, states.get(id) || {}, patch); states.set(id, s); const listener = listeners.get(id); if (listener) listener(s); }
  function clearTicker() { clearInterval(ticker); ticker = null; }
  async function persist(id) {
    const audio = pending.get(id); if (!audio || audio.saving) return;
    audio.saving = true; emit(id, { recording: false, starting: false, savingAudio: true, audioError: '' });
    try {
      if (!audio.savedPath) {
        const target = platform.env.USER_DATA_PATH + '/life-' + id + '-' + Date.now() + '.mp3';
        audio.savedPath = await new Promise((resolve, reject) => platform.getFileSystemManager().saveFile({ tempFilePath: audio.tempFilePath, filePath: target, success: r => resolve(r.savedFilePath || target), fail: () => reject(new Error('原声文件保存失败，请释放设备空间后点击重试保存')) }));
      }
      const targetRepository = audio.repository || repository;
      if (audio.parentId && !audio.recordId) audio.recordId = targetRepository.createRecord('voice', audio.parentId).id;
      const record = targetRepository.attachAudio(audio.recordId || id, audio.savedPath, audio.duration);
      pending.delete(id); emit(id, { savingAudio: false, canRetryAudio: false, interrupted: !!audio.interrupted, record, seconds: Math.round(audio.duration / 1000), audioError: audio.notice || '' });
    } catch (e) { emit(id, { savingAudio: false, canRetryAudio: true, audioError: e.message }); }
    finally { audio.saving = false; }
  }
  manager.onStart(() => {
    if (!job) { manager.stop(); return; }
    job.startedAt = Date.now(); emit(job.id, { starting: false, recording: true, seconds: 0 });
    clearTicker(); ticker = setInterval(() => { if (!job) return; const seconds = Math.min(job.maxSeconds, Math.floor((Date.now() - job.startedAt) / 1000)); emit(job.id, { seconds }); if (seconds >= job.maxSeconds) manager.stop(); }, 1000);
    if (job.stopRequested) manager.stop();
  });
  manager.onStop(result => {
    clearTicker(); const current = job; job = null; if (!current) return;
    emit(current.id, { recording: false, starting: false });
    if (current.cancelled) {
      if (result.tempFilePath) platform.getFileSystemManager().unlink({ filePath: result.tempFilePath, fail() {} });
      emit(current.id, { cancelled: true, audioError: '' }); return;
    }
    if (!result.tempFilePath || !result.fileSize || !result.duration || result.duration < 500) { emit(current.id, { audioError: '录音为空或太短，请至少讲一句完整的话' }); return; }
    if (current.transient) {
      emit(current.id, { tempFilePath: result.tempFilePath, duration: result.duration });
      return;
    }
    pending.set(current.id, { tempFilePath: result.tempFilePath, duration: result.duration, notice: current.notice, interrupted: current.interrupted, parentId: current.parentId, repository: current.repository }); persist(current.id);
  });
  manager.onError(error => { clearTicker(); const current = job; job = null; if (current) { const e = recordPermissionError(error, '麦克风不可用或录音失败，请检查授权及是否被其他应用占用'); emit(current.id, { recording: false, starting: false, audioError: e.message, needSettings: e.code === 'RECORD_AUTH_DENIED' }); } });
  manager.onInterruptionBegin(() => { if (job) { job.interrupted = true; job.notice = '录音被系统打断，已停止；可回听已保存部分后重新录制'; manager.stop(); } });
  return {
    subscribe(id, listener) { listeners.set(id, listener); const s = states.get(id); if (s) listener(s); return () => { if (listeners.get(id) === listener) listeners.delete(id); }; },
    start(id, options = {}) {
      if (job || pending.has(id)) throw new Error('上一段录音仍在处理，请保存或重试后再开始');
      const maxSeconds = options.transient ? 60 : 180;
      job = { id, startedAt: null, maxSeconds, transient: !!options.transient, parentId: options.parentId || null, repository: options.transient ? null : repository.forRecord ? repository.forRecord(id) : repository }; emit(id, { starting: true, recording: false, savingAudio: false, canRetryAudio: false, cancelled: false, interrupted: false, needSettings: false, audioError: '', seconds: 0 });
      try { manager.start({ duration: maxSeconds * 1000, sampleRate: 16000, numberOfChannels: 1, encodeBitRate: 48000, format: 'mp3' }); }
      catch (e) { job = null; emit(id, { starting: false }); throw new Error('无法启动录音，请检查麦克风'); }
    },
    stop(id, leaving) { if (job && job.id === id) { job.stopRequested = true; if (leaving) { job.interrupted = true; job.notice = '离开录音页已自动停止，请回听已保存部分'; } manager.stop(); clearTicker(); } },
    cancel(id) { if (job && job.id === id) { job.cancelled = true; job.stopRequested = true; manager.stop(); clearTicker(); } },
    pendingSession(parentId) {
      const target = repository.forRecord ? repository.forRecord(parentId) : repository;
      if (job && job.parentId === parentId && job.repository === target) return job.id;
      for (const [id, audio] of pending) if (audio.parentId === parentId && audio.repository === target) return id;
      return null;
    },
    forget(id) { if (!pending.has(id) && (!job || job.id !== id)) states.delete(id); },
    retry: persist
  };
}
let recorder;
function getRecorderService() { if (!recorder) recorder = createRecorderService(wx, { forRecord: () => getRepository() }); return recorder; }
module.exports = { exists, createPlayer, createRecorderService, getRecorderService };
