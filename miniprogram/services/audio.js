const { getRepository } = require('./repository');
function exists(path) { if (String(path).startsWith('cloud://')) return Promise.resolve(); return new Promise((resolve, reject) => wx.getFileSystemManager().access({ path, success: resolve, fail: () => { try { const journal = require('./account').getRepository().journal(); if (journal.state.records.some(r => journal.localAudio[r.id] === path && String(r.audioPath).startsWith('cloud://'))) { resolve(); return; } } catch (e) {} reject(new Error('原声文件不可用，可能已被清理。文字和节点仍保留')); } })); }
function createPlayer(onState, onError) {
  const player = wx.createInnerAudioContext();
  let disposed = false;
  player.onPlay(() => onState(true)); player.onStop(() => onState(false)); player.onPause(() => onState(false)); player.onEnded(() => onState(false));
  player.onError(() => { onState(false); onError(new Error('原声播放失败，请确认文件仍在本机并重试')); });
  return { async play(path) { if (disposed) return; const playable = await require('./media').resolve(path); await exists(playable); if (disposed) return; player.src = playable; player.play(); }, stop() { if (!disposed) player.stop(); }, destroy() { if (disposed) return; disposed = true; player.stop(); player.destroy(); } };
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
      const record = (audio.repository || repository).attachAudio(id, audio.savedPath, audio.duration);
      pending.delete(id); emit(id, { savingAudio: false, canRetryAudio: false, record, seconds: Math.round(audio.duration / 1000), audioError: audio.notice || '' });
    } catch (e) { emit(id, { savingAudio: false, canRetryAudio: true, audioError: e.message }); }
    finally { audio.saving = false; }
  }
  manager.onStart(() => {
    if (!job) { manager.stop(); return; }
    job.startedAt = Date.now(); emit(job.id, { starting: false, recording: true, seconds: 0 });
    clearTicker(); ticker = setInterval(() => { if (!job) return; const seconds = Math.min(180, Math.floor((Date.now() - job.startedAt) / 1000)); emit(job.id, { seconds }); if (seconds >= 180) manager.stop(); }, 1000);
    if (job.stopRequested) manager.stop();
  });
  manager.onStop(result => {
    clearTicker(); const current = job; job = null; if (!current) return;
    emit(current.id, { recording: false, starting: false });
    if (!result.tempFilePath || !result.fileSize || !result.duration || result.duration < 500) { emit(current.id, { audioError: '录音为空或太短，请至少讲一句完整的话' }); return; }
    pending.set(current.id, { tempFilePath: result.tempFilePath, duration: result.duration, notice: current.notice, repository: current.repository }); persist(current.id);
  });
  manager.onError(() => { clearTicker(); const current = job; job = null; if (current) emit(current.id, { recording: false, starting: false, audioError: '麦克风不可用或录音失败，请检查授权及是否被其他应用占用' }); });
  manager.onInterruptionBegin(() => { if (job) { job.notice = '录音被系统打断，已停止；可回听已保存部分后重新录制'; manager.stop(); } });
  return {
    subscribe(id, listener) { listeners.set(id, listener); const s = states.get(id); if (s) listener(s); return () => { if (listeners.get(id) === listener) listeners.delete(id); }; },
    start(id) {
      if (job || pending.has(id)) throw new Error('上一段录音仍在处理，请保存或重试后再开始');
      job = { id, startedAt: null, repository: repository.forRecord ? repository.forRecord(id) : repository }; emit(id, { starting: true, recording: false, audioError: '', seconds: 0 });
      try { manager.start({ duration: 180000, sampleRate: 16000, numberOfChannels: 1, encodeBitRate: 48000, format: 'mp3' }); }
      catch (e) { job = null; emit(id, { starting: false }); throw new Error('无法启动录音，请检查麦克风'); }
    },
    stop(id, leaving) { if (job && job.id === id) { job.stopRequested = true; if (leaving) job.notice = '离开录音页已自动停止，请回听已保存部分'; manager.stop(); clearTicker(); } },
    retry: persist
  };
}
let recorder;
function getRecorderService() { if (!recorder) recorder = createRecorderService(wx, { forRecord: () => getRepository() }); return recorder; }
module.exports = { exists, createPlayer, createRecorderService, getRecorderService };
