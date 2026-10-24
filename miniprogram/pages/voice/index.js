const { openPage } = require('../../utils/navigation');
const { readablePage } = require('../../services/reading');
const { editorDefinition } = require('../../services/storyEditor');
const { getRepository } = require('../../services/repository');
const { getRecorderService, createPlayer, exists } = require('../../services/audio');
const { modal } = require('../../utils/page');
const api = require('../../services/apiClient');
const { recordPermissionError } = require('../../services/recordPermission');
const base = editorDefinition('voice');
Page(readablePage(Object.assign({}, base, {
  data: Object.assign({}, base.data, { seconds: 0, clock: '00:00', recording: false, starting: false, savingAudio: false, canRetryAudio: false, audioError: '', audioLocation: '', playing: false, loadingAudio: false, transcribing: false, needSettings: false, authorizing: false, showPrivacy: false, privacyName: '小程序隐私保护指引' }),
  beforeDeleteRecord() {
    clearTimeout(this._draftTimer);
    if (this._player) this._player.stop();
    this.setData({ playing: false });
  },
  recordDeleted() { this._id = null; this._dirty = false; this.setData({ record: null }); },
  onLoad(q) {
    base.onLoad.call(this, q); this._recorder = getRecorderService();
    const linkage = this.data.record && this.data.record.guidanceParent;
    if (linkage) {
      try { const parent = getRepository().read().records.find(r => r.id === linkage.recordId); if (!parent || !parent.guidance) throw new Error('原对话不存在，请返回后重新打开');
        this._guideParent = parent.id; this._guideVersion = linkage.version;
        const last = parent.guidance.messages.slice(0, linkage.version).filter(m => m.role === 'assistant').pop(); this.setData({ guideParent: parent.id, guideQuestion: last && last.content || '讲一句你想留下的话。' });
      } catch (e) { this.setData({ error: e.message }); }
    }
  },
  onShow() {
    base.onShow.call(this);
    if (!this._id) return;
    this._recorder = this._recorder || getRecorderService();
    if (this._unsubscribe) this._unsubscribe();
    this._unsubscribe = this._recorder.subscribe(this._id, state => {
      if (!this._active) return;
      try { this.assertEditorContext(); } catch (e) { this.setData({ audioError: e.message }); return; }
      const patch = Object.assign({}, state); if (state.seconds !== undefined) patch.clock = this.clock(state.seconds);
      if (state.record) { patch.audioLocation = String(state.record.audioPath).startsWith('cloud://') ? '原声已备份到云端' : '原声已保存到本机'; patch.saveState = patch.audioLocation; }
      this.setData(patch);
    });
    try { const r = getRepository().read().records.find(x => x.id === this._id); if (r && !this._dirty) this.setData({ record: r, text: r.currentText, title: r.title, count: r.currentText.length, remaining: 10000 - r.currentText.length, clock: this.clock(Math.round(r.audioDuration / 1000)), audioLocation: String(r.audioPath).startsWith('cloud://') ? '原声已备份到云端' : '原声已保存到本机' }); } catch (e) { this.setData({ error: e.message }); }
    this._player = createPlayer(playing => { if (this._active) this.setData({ playing }); }, e => { if (this._active) this.setData({ audioError: e.message }); });
  },
  clock(seconds) { return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0'); },
  async begin() {
    if (!this._id || !this.data.record || this.data.authorizing || this.data.starting || this.data.recording || this.data.record.audioPath || this.data.savingAudio) return;
    this.setData({ authorizing: true, audioError: '', needSettings: false });
    const epoch = this._audioEpoch || 0;
    try {
      this.assertEditorContext();
      if (wx.getPrivacySetting) {
        const privacy = await new Promise((resolve, reject) => wx.getPrivacySetting({ success: resolve, fail: e => reject(recordPermissionError(e, '无法读取隐私授权状态，请检查小程序隐私配置')) }));
        if (!this._active || epoch !== (this._audioEpoch || 0)) return;
        if (privacy.needAuthorization) { this.setData({ showPrivacy: true, privacyName: privacy.privacyContractName || '小程序隐私保护指引' }); return; }
      }
      await new Promise((resolve, reject) => wx.authorize({ scope: 'scope.record', success: resolve, fail: e => reject(recordPermissionError(e)) }));
      if (!this._active || epoch !== (this._audioEpoch || 0)) return;
      this.assertEditorContext();
      this._recorder.start(this._id);
    } catch (e) { if (this._active && epoch === (this._audioEpoch || 0)) this.setData({ audioError: e.message, needSettings: e.code === 'RECORD_AUTH_DENIED' }); }
    finally { if (this._active && epoch === (this._audioEpoch || 0)) this.setData({ authorizing: false }); }
  },
  agreePrivacy(e) {
    const result = e && e.detail || {};
    if (/fail|deny|denied|cancel/i.test(result.errMsg || '')) { this.setData({ audioError: recordPermissionError(result, '隐私同意未完成，请重试或继续使用文字记录').message, authorizing: false }); return; }
    this.setData({ showPrivacy: false, authorizing: false }); return this.begin();
  },
  rejectPrivacy() { this.setData({ showPrivacy: false, authorizing: false, audioError: '未同意录音所需隐私授权，可以继续使用文字记录' }); },
  contract() { wx.openPrivacyContract({ fail: () => this.setData({ audioError: '隐私指引暂无法打开，请先在小程序后台配置' }) }); },
  settings() { wx.openSetting({ success: r => this.setData({ needSettings: !r.authSetting['scope.record'], audioError: r.authSetting['scope.record'] ? '麦克风已授权，请点击开始录音' : '麦克风仍未授权，可以改用文字记录' }) }); },
  end() { this._recorder.stop(this._id, false); },
  retryAudio() { this._recorder.retry(this._id); },
  async play() { if (this.data.loadingAudio) return; if (this.data.playing) { this._player.stop(); return; } const epoch = this._audioEpoch || 0; this.setData({ loadingAudio: true, audioError: '' }); try { await this._player.play(this.data.record.audioPath); } catch (e) { if (this._active && epoch === (this._audioEpoch || 0)) this.setData({ audioError: e.message }); } finally { if (this._active && epoch === (this._audioEpoch || 0)) this.setData({ loadingAudio: false }); } },
  async rerecord() {
    const result = await modal({ title: '重新录制', content: '会打开一条新的语音记录，当前已保存的原声和文字继续保留。' });
    if (this._active && result.confirm && this.flush(false)) openPage(this, { replace: true, url: '/pages/voice/index' });
  },
  async transcribe() {
    if (this.data.transcribing || this.data.extracting || !this.data.record.audioPath || this.data.record.originalTranscript !== null) return;
    const record = this.flush(false); if (!record) return;
    const epoch = this._audioEpoch || 0;
    if (this._player) this._player.stop(); this.setData({ transcribing: true, error: '', audioError: '' });
    try {
      await exists(record.audioPath); if (!this._active || epoch !== (this._audioEpoch || 0)) return;
      this._transcription = api.transcribe(record.audioPath, record.id); const result = await this._transcription;
      if (!this._active || epoch !== (this._audioEpoch || 0)) return;
      this.assertEditorContext();
      if (!this.flush(false)) return;
      const updated = this._repo.applyTranscript(record.id, result.text, record.audioPath, record.inputVersion);
      this.setData({ record: updated, text: updated.currentText, count: updated.currentText.length, remaining: 10000 - updated.currentText.length, saveState: '原始转写已保存，可修改当前文本' });
    } catch (e) { if (this._active && epoch === (this._audioEpoch || 0)) this.setData({ error: e.message }); }
    finally { if (epoch === (this._audioEpoch || 0)) { this._transcription = null; if (this._active) this.setData({ transcribing: false }); } }
  },
  async useAsAnswer() {
    if (!this._guideParent || this._answerSubmitted || this.data.transcribing || this.data.extracting) return;
    const record = this.flush(true); if (!record) return;
    if (record.originalTranscript === null) { this.setData({ error: '请先把原声转成文字并核对，再作为回答。' }); return; }
    try { getRepository().appendGuidedAnswer(this._guideParent, record.currentText, this._guideVersion, record.id); this._answerSubmitted = true; wx.navigateBack(); }
    catch (e) { this.setData({ error: e.message }); }
  },
  cleanupVoice() {
    this._audioEpoch = (this._audioEpoch || 0) + 1; this._active = false;
    if (this._recorder) this._recorder.stop(this._id, true);
    if (this._unsubscribe) { this._unsubscribe(); this._unsubscribe = null; }
    if (this._transcription) { this._transcription.abort(); this._transcription = null; }
    if (this._player) { this._player.destroy(); this._player = null; }
    this.setData({ playing: false, loadingAudio: false, transcribing: false, authorizing: false, showPrivacy: false }); base.leaveEditor.call(this);
  },
  onHide() { this.cleanupVoice(); }, onUnload() { this.cleanupVoice(); }
})));
