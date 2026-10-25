const { openPage } = require('../utils/navigation');
const { getRecorderService, exists } = require('./audio');
const { uid } = require('./repository');
const { recordPermissionError } = require('./recordPermission');
const { MAX_VOICE_SOURCES, voiceSources } = require('./guidance');
const api = require('./apiClient');
const { updateView } = require('../utils/view');

const data = { voiceMode: false, inputFocus: false, voiceBusy: false, voiceRecording: false, voiceStarting: false, voiceSaving: false, voiceTranscribing: false, voiceCancel: false, voiceSeconds: 0, voiceClock: '00:00', voiceError: '', voiceHint: '', voicePending: null, voiceRetryAudio: false, voiceNeedSettings: false, voicePrivacy: false, voicePrivacyName: '小程序隐私保护指引', voiceDraftCount: 0, voiceBars: Array.from({ length: 27 }, (_, i) => ({ id: i, delay: (i % 7) * -110 })) };
function y(event) { const touch = event && (event.touches && event.touches[0] || event.changedTouches && event.changedTouches[0]); return touch && Number(touch.clientY); }
function clock(seconds) { return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0'); }
const methods = {
  voice() {
    if (this.data.voiceBusy) return;
    const voiceMode = !this.data.voiceMode;
    this.setData({ voiceMode, inputFocus: false, voiceError: '', voiceHint: '' }, () => {
      if (!voiceMode) this.afterLayout(() => { if (this._active && !this.data.voiceMode) this.setData({ inputFocus: true }); });
    });
    if (voiceMode && wx.hideKeyboard) wx.hideKeyboard();
    this.afterLayout(() => { this.measureScroll(); if (this._followTail) this.scrollLatest(); });
  },
  inputFocused() { this.setData({ inputFocus: true }); },
  inputBlurred() { this.setData({ inputFocus: false }); },
  bindInlineRecorder(session) {
    if (this._voiceUnsubscribe) this._voiceUnsubscribe();
    this._inlineRecorder = this._inlineRecorder || getRecorderService(); this._voiceSession = session;
    this._voiceUnsubscribe = this._inlineRecorder.subscribe(session, state => {
      if (!this._active) return;
      try { this.assertContext(); } catch (e) { return; }
      const holding = !!this._voiceHold;
      updateView(this, { voiceBusy: !!(state.starting || state.recording || state.savingAudio), voiceStarting: !!state.starting, voiceRecording: !!state.recording && holding,
        voiceSaving: !!state.savingAudio, voiceSeconds: state.seconds || 0, voiceClock: clock(state.seconds || 0), voiceRetryAudio: !!state.canRetryAudio, voiceNeedSettings: !!state.needSettings, voiceError: state.audioError || '' });
      if (!state.starting && !state.recording && !state.savingAudio && (state.record || state.audioError || state.cancelled)) {
        this._voiceHold = null; this.setData({ voiceCancel: false });
      }
      if (state.cancelled) { this.setData({ voiceHint: '已取消，这段语音不会转写', voiceBusy: false }); this._voiceAutoTranscribe = false; }
      if (state.record) {
        this.setData({ voicePending: { id: state.record.id, transcribed: state.record.originalTranscript !== null }, voiceBusy: false });
        if (this._voiceAutoTranscribe && !state.interrupted) { this._voiceAutoTranscribe = false; this.transcribeInline(); }
      }
    });
  },
  restoreInlineVoice() {
    if (!this._id) return;
    const state = this._repo.read(), parent = state.records.find(r => r.id === this._id);
    const used = parent.guidance.messages.reduce((ids, message) => ids.concat(voiceSources(message)), []).concat(this._draftSources || []);
    const candidates = state.records.filter(r => r.guidanceParent && r.guidanceParent.recordId === this._id && r.audioPath && !used.includes(r.id)).sort((a, b) => b.createdAt - a.createdAt);
    const pending = this._requestedVoiceId ? candidates.find(r => r.id === this._requestedVoiceId) : candidates[0];
    if (this._requestedVoiceId && !pending) { this.setData({ voicePending: null, voiceError: '这段原声已处理，或不属于当前对话。请从记录页重新打开。' }); return; }
    this.setData({ voicePending: pending ? { id: pending.id, transcribed: pending.originalTranscript !== null } : null, voiceDraftCount: (this._draftSources || []).length });
    if (!this._inlineRecorder && wx.getRecorderManager) this._inlineRecorder = getRecorderService();
    if (this._inlineRecorder && !this._requestedVoiceId) {
      const session = this._inlineRecorder.pendingSession(this._id);
      if (session) { this._voiceAutoTranscribe = false; this.bindInlineRecorder(session); }
    }
  },
  holdStart(event) { return this.startInline(event, 'hold'); },
  tapRecord() {
    const interaction = this._voiceHold;
    if (interaction && interaction.kind === 'tap') {
      if (interaction.started) { this._voiceHold = null; this.setData({ voiceRecording: false, voiceSaving: true }); this._inlineRecorder.stop(this._voiceSession, false); }
      return;
    }
    return this.startInline(null, 'tap');
  },
  cancelInline() {
    const interaction = this._voiceHold;
    if (!interaction) return;
    interaction.cancel = true; this._voiceHold = null; this._voiceAutoTranscribe = false;
    if (interaction.started && this._inlineRecorder) this._inlineRecorder.cancel(this._voiceSession);
    this.setData({ voiceRecording: false, voiceCancel: false, voiceHint: '已取消，这段语音不会转写' });
  },
  async startInline(event, kind) {
    if (!this.data.voiceMode || this.data.asking || this.data.extracting || this.data.voiceBusy || this.data.voiceRetryAudio || this.data.voicePrivacy) return;
    if ((this._draftSources || []).length >= MAX_VOICE_SOURCES) { this.setData({ voiceError: '当前回答已有 10 段语音，请先发送，再继续说。' }); return; }
    if (!this.flush(false)) return;
    const hold = { y: y(event), cancel: false, kind }; this._voiceHold = hold; this._voiceAttempt = hold; this._voiceAutoTranscribe = false;
    this.setData({ voiceBusy: true, voiceStarting: true, voiceError: '', voiceHint: '', voiceNeedSettings: false, voiceCancel: false });
    try {
      if (wx.getPrivacySetting) {
        const privacy = await new Promise((resolve, reject) => wx.getPrivacySetting({ success: resolve, fail: e => reject(recordPermissionError(e)) }));
        if (!this._active || this._voiceHold !== hold) return;
        if (privacy.needAuthorization) { this._voiceHold = null; this.setData({ voicePrivacy: true, voicePrivacyName: privacy.privacyContractName || '小程序隐私保护指引' }); return; }
      }
      if (wx.getSetting) {
        const setting = await new Promise((resolve, reject) => wx.getSetting({ success: resolve, fail: e => reject(recordPermissionError(e)) }));
        if (!this._active || this._voiceHold !== hold) return;
        if (!setting.authSetting || !setting.authSetting['scope.record']) {
          await new Promise((resolve, reject) => wx.authorize({ scope: 'scope.record', success: resolve, fail: e => reject(recordPermissionError(e)) }));
          if (this._active && this._voiceHold === hold) this.setData({ voiceHint: kind === 'tap' ? '麦克风已授权，请点击开始说话' : '麦克风已授权，请重新按住说话' });
          return;
        }
      } else await new Promise((resolve, reject) => wx.authorize({ scope: 'scope.record', success: resolve, fail: e => reject(recordPermissionError(e)) }));
      if (!this._active || this._voiceHold !== hold || hold.cancel) return;
      this.assertContext();
      this._inlineRecorder = this._inlineRecorder || getRecorderService();
      const session = uid('speech'); this.bindInlineRecorder(session); this._voiceAutoTranscribe = true;
      this._requestedVoiceId = null;
      this._voiceHold = hold; this._inlineRecorder.start(session, { parentId: this._id });
      hold.started = true;
    } catch (e) { if (this._active && this._voiceAttempt === hold) { this._voiceHold = null; this.setData({ voiceError: e.message, voiceNeedSettings: e.code === 'RECORD_AUTH_DENIED' }); } }
    finally { if (this._active && !hold.started && this._voiceAttempt === hold) { this._voiceHold = null; this.setData({ voiceBusy: false, voiceStarting: false }); } }
  },
  holdMove(event) {
    if (!this._voiceHold || this._voiceHold.kind !== 'hold') return;
    const current = y(event), start = this._voiceHold.y;
    const cancel = Number.isFinite(current) && Number.isFinite(start) && start - current > 60;
    this._voiceHold.cancel = cancel;
    if (this.data.voiceCancel !== cancel) this.setData({ voiceCancel: cancel });
  },
  holdEnd() {
    if (this._voiceHold && this._voiceHold.kind !== 'hold') return;
    const hold = this._voiceHold; this._voiceHold = null;
    if (!hold) return;
    if (hold.started && this._inlineRecorder) {
      if (hold.cancel) { this._voiceAutoTranscribe = false; this._inlineRecorder.cancel(this._voiceSession); }
      else { this.setData({ voiceSaving: true }); this._inlineRecorder.stop(this._voiceSession, false); }
    } else { this.setData({ voiceHint: '准备好后，再按住说话', voiceCancel: false }); }
    this.setData({ voiceRecording: false });
  },
  holdCancel() { if (this._voiceHold) { this._voiceHold.cancel = true; this.holdEnd(); } },
  async transcribeInline() {
    if (!this._active || this.data.asking || this.data.extracting || this.data.voiceTranscribing || this.data.voiceRecording || this.data.voiceSaving || this.data.voiceStarting || !this.data.voicePending) return;
    const epoch = (this._voiceEpoch || 0) + 1; this._voiceEpoch = epoch;
    let record;
    this.setData({ voiceBusy: true, voiceTranscribing: true, voiceError: '', voiceHint: '' });
    try {
      this.assertContext(); const state = this._repo.read(), parent = state.records.find(r => r.id === this._id);
      record = state.records.find(r => r.id === this.data.voicePending.id);
      if (!record || !record.guidanceParent || record.guidanceParent.recordId !== parent.id) throw new Error('这段语音不属于当前对话，请重新打开。');
      const version = parent.guidance.version;
      if (record.originalTranscript === null) {
        await exists(record.audioPath); if (!this._active || epoch !== this._voiceEpoch) return;
        this._inlineTranscription = api.transcribe(record.audioPath, record.id); const result = await this._inlineTranscription;
        if (!this._active || epoch !== this._voiceEpoch) return;
        this.assertContext(); record = this._repo.applyTranscript(record.id, result.text, record.audioPath, record.inputVersion);
      }
      this.assertContext();
      if (this._repo.read().records.find(r => r.id === this._id).guidance.version !== version) throw new Error('对话已变化，原声与转写已保留，请核对后重试放入输入框。');
      const sources = (this._draftSources || []).concat(record.id);
      if (sources.length > MAX_VOICE_SOURCES) throw new Error('当前回答已有 10 段语音，请先发送，再继续。');
      const text = (this.data.draft.trim() ? this.data.draft.trimEnd() + '\n' : '') + record.currentText;
      if (!record.currentText.trim()) throw new Error('这段转写没有文字，可以回听原声后重新录制。');
      if (text.length > this.data.remaining) throw new Error('加上这段转写会超过文字上限，原声与转写已保留。请先处理当前文字，再重试放入。');
      this._draftSources = sources; this._draftDirty = true;
      this._requestedVoiceId = null;
      this.setData({ draft: text, hasDraft: true, voiceMode: false, voicePending: null, voiceDraftCount: sources.length, voiceHint: '' });
      this.flushDraft(); this.afterLayout(() => { this.measureScroll(); if (this._followTail) this.scrollLatest(); });
    } catch (e) { if (this._active && epoch === this._voiceEpoch) this.setData({ voiceError: e.message, voicePending: record ? { id: record.id, transcribed: record.originalTranscript !== null } : this.data.voicePending, voiceHint: '原声已保留，可重试或回听' }); }
    finally { if (epoch === this._voiceEpoch) { this._inlineTranscription = null; if (this._active) this.setData({ voiceBusy: false, voiceTranscribing: false }); } }
  },
  retryInlineAudio() { if (this._inlineRecorder && this._voiceSession && !this.data.voiceBusy) { this._voiceAutoTranscribe = true; this._inlineRecorder.retry(this._voiceSession); } },
  inlineSource() {
    const sources = this.data.voicePending ? [this.data.voicePending.id] : this._draftSources || [];
    if (!sources.length || !this.flush(false)) return;
    const open = id => openPage(this, { url: '/pages/record-detail/index?id=' + id });
    if (sources.length === 1) open(sources[0]);
    else if (sources.length > 6) openPage(this, { url: '/pages/record-detail/index?id=' + this._id + '&sources=1' });
    else wx.showActionSheet({ itemList: sources.map((id, i) => '回听原声 ' + (i + 1)), success: result => { if (this._active && sources[result.tapIndex]) open(sources[result.tapIndex]); } });
  },
  agreeVoicePrivacy(event) {
    if (/fail|deny|cancel/i.test(event.detail && event.detail.errMsg || '')) { this.setData({ voiceError: '隐私同意未完成，可以继续打字。' }); return; }
    this.setData({ voicePrivacy: false, voiceHint: this.data.voiceControl === 'hold' ? '已同意，请重新按住说话' : '已同意，请点击开始说话' });
  },
  rejectVoicePrivacy() { this.setData({ voicePrivacy: false, voiceError: '未同意录音所需隐私授权，可以继续打字。' }); },
  voiceContract() { wx.openPrivacyContract({ fail: () => this.setData({ voiceError: '隐私指引暂无法打开，请稍后重试。' }) }); },
  voiceSettings() { wx.openSetting({ success: result => { if (this._active) this.setData({ voiceNeedSettings: !result.authSetting['scope.record'], voiceError: result.authSetting['scope.record'] ? '' : '麦克风仍未授权，可以继续打字。', voiceHint: result.authSetting['scope.record'] ? '授权成功，请重新开始说话' : '' }); } }); },
  cleanupInlineVoice() {
    this._voiceEpoch = (this._voiceEpoch || 0) + 1; this._voiceAutoTranscribe = false; this._voiceHold = null; this._voiceAttempt = null;
    if (this._inlineTranscription) { this._inlineTranscription.abort(); this._inlineTranscription = null; }
    if (this._inlineRecorder && this._voiceSession) this._inlineRecorder.stop(this._voiceSession, true);
    if (this._voiceUnsubscribe) { this._voiceUnsubscribe(); this._voiceUnsubscribe = null; }
    this.setData({ voiceBusy: false, voiceStarting: false, voiceRecording: false, voiceSaving: false, voiceTranscribing: false, voiceCancel: false, voicePrivacy: false });
  }
};
module.exports = { data, methods };
