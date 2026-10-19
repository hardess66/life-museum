const { openPage } = require('../../utils/navigation');
const { readablePage } = require('../../services/reading');
const { getRepository } = require('../../services/repository');
const { editorDefinition } = require('../../services/storyEditor');
const { guard, modal } = require('../../utils/page');
const { TOPICS, topicFor, nextQuestion, isPauseRequest, voiceSources } = require('../../services/guidance');
const inlineVoice = require('../../services/guidedVoice');
const api = require('../../services/apiClient');
const base = editorDefinition('text');
const { updateView } = require('../../utils/view');
const unsaved = new Map();
Page(readablePage(Object.assign({}, base, inlineVoice.methods, {
  data: Object.assign({}, base.data, inlineVoice.data, { topics: TOPICS.map(t => ({ id: t.id, label: t.label })), draft: '', hasDraft: false, saveFailed: false, messages: [], topicLabel: '', smart: false, asking: false, notice: '', preview: null, scrollTarget: '', answerCount: 0, viewportHeight: 0, keyboardOpen: false, showJump: false }),
  onLoad(query) {
    this._active = true; this._epoch = 0; this._query = query || {};
    this._requestedVoiceId = this._query.source || null;
    this._followTail = true;
    this.initialize();
  },
  initialize() {
    try {
      const state = guard(); if (!state) return;
      this._repo = getRepository();
      const record = this._query.id ? state.records.find(r => r.id === this._query.id) : this._repo.createGuidedRecord(this._query.topic);
      if (!record || !record.guidance) throw new Error('引导记录不存在，请返回首页重新打开');
      this._id = record.id; this._personId = state.person.id; this._draftDirty = false;
      const recovery = unsaved.get(record.id), draft = recovery ? recovery.draft : record.guidance.draft;
      // A new conversation opens at the welcome, not halfway through it.
      this._followTail = !!(record.currentText.trim() || draft.trim());
      this._draftSources = recovery ? recovery.sources : record.guidance.draftSourceRecordIds || [];
      this.setData({ person: state.person, draft, hasDraft: !!draft.trim(), voiceMode: this._query.input === 'voice' && !draft.trim(), voiceDraftCount: this._draftSources.length, saveFailed: unsaved.has(record.id), error: '' });
      this._draftDirty = unsaved.has(record.id); this.reload();
      if (this._draftDirty) this.setData({ notice: '已找回上次尚未保存的回答。', error: '请重试保存，确认成功后再离开。' });
    } catch (e) { this.setData({ error: e.message }); }
  },
  assertContext() {
    if (!this._repo || getRepository() !== this._repo || this._repo.read().person.id !== this._personId) throw new Error('当前人物或账号已变化，请返回首页重新打开');
  },
  onReady() { this._ready = true; this.refreshViewport(); },
  afterLayout(callback) { if (wx.nextTick) wx.nextTick(callback); else callback(); },
  refreshViewport() {
    if (!this._active || this.data.keyboardOpen) return;
    let info;
    try { info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync && wx.getSystemInfoSync(); if (info) this._windowWidth = info.windowWidth; } catch (e) {}
    if (!wx.createSelectorQuery) { if (info && info.windowHeight > 0) { this._windowHeight = info.windowHeight; this.setData({ viewportHeight: info.windowHeight }); } return; }
    this.setData({ viewportHeight: 0 });
    this.afterLayout(() => {
      if (!this._active) return;
      wx.createSelectorQuery().in(this).select('.guided-page').boundingClientRect(rect => {
        if (!rect || !rect.height || !this._active || this.data.keyboardOpen) return;
        this._windowHeight = rect.height; this.setData({ viewportHeight: rect.height }); this.afterLayout(() => this.measureScroll());
      }).exec();
    });
  },
  measureScroll() {
    if (!wx.createSelectorQuery || !this._active) return;
    wx.createSelectorQuery().in(this).select('.conversation-scroll').boundingClientRect(rect => { if (rect && this._active) this._scrollViewport = rect.height; }).exec();
  },
  keyboardChanged(event) {
    if (!this._windowHeight || !this._active) return;
    const height = Math.max(0, Number(event.detail && event.detail.height) || 0);
    this.setData({ viewportHeight: Math.max(180, this._windowHeight - height), keyboardOpen: height > 0 });
    clearTimeout(this._viewportTimer);
    if (!height) this._viewportTimer = setTimeout(() => this.refreshViewport(), 300);
    this.afterLayout(() => { this.measureScroll(); if (this._followTail) this.scrollLatest(); });
  },
  onResize(event) {
    if (!this._active || this.data.keyboardOpen || !event.size || !event.size.windowWidth || event.size.windowWidth === this._windowWidth) return;
    this._windowWidth = event.size.windowWidth; this.refreshViewport();
  },
  inputLinesChanged() { this.afterLayout(() => { this.measureScroll(); if (this._followTail) this.scrollLatest(); }); },
  scrollChanged(event) {
    if (!this._scrollViewport || Date.now() < (this._autoScrollUntil || 0)) return;
    const detail = event.detail || {};
    this._followTail = detail.scrollHeight - detail.scrollTop - this._scrollViewport < 64;
    if (this.data.showJump === this._followTail) this.setData({ showJump: !this._followTail });
  },
  touchConversation() { this._autoScrollUntil = 0; },
  scrollLatest() {
    if (!this._active) return;
    this._followTail = true; this._autoScrollUntil = Date.now() + 350;
    const target = this.data.preview ? 'story-preview' : 'conversation-end';
    this.setData({ scrollTarget: '', showJump: false }); this.afterLayout(() => { if (this._active) this.setData({ scrollTarget: target }); });
  },
  onShow() {
    this._active = true;
    if (this._ready) this.refreshViewport();
    if (!this._id) return;
    try {
      this.assertContext(); this.reload(); this.restoreInlineVoice();
      const last = this.data.messages[this.data.messages.length - 1];
      if (last && last.role === 'user' && !this.data.preview && this.data.record.status !== 'organized') this.ask();
    } catch (e) { this.setData({ error: e.message }); }
  },
  reload() {
    const state = this._repo.read(), record = state.records.find(r => r.id === this._id);
    if (!record || !record.guidance) throw new Error('这段讲述暂不可用，请返回首页重试');
    if (!this._draftDirty) {
      this._draftSources = record.guidance.draftSourceRecordIds || [];
      updateView(this, { draft: record.guidance.draft, hasDraft: !!record.guidance.draft.trim(), voiceDraftCount: this._draftSources.length });
    }
    const messages = record.guidance.messages;
    const previousIds = this._seenMessageIds;
    const viewMessages = messages.map(message => ({ id: message.id, role: message.role, content: message.content, sources: voiceSources(message), enter: !!previousIds && !previousIds.has(message.id) }));
    this._seenMessageIds = new Set(messages.map(message => message.id));
    const batch = state.batches.filter(b => b.recordId === record.id && b.inputVersion === record.inputVersion && b.inputTextSnapshot === record.currentText && !b.confirmedAt).pop();
    this._record = record;
    const changed = updateView(this, { record: { id: record.id, status: record.status }, text: record.currentText, title: record.title, count: record.currentText.length,
      remaining: Math.max(0, 10000 - record.currentText.length - (record.currentText ? 2 : 0)),
      messages: viewMessages, smart: record.guidance.smart, topicLabel: topicFor(record.guidance.topic).label,
      answerCount: messages.filter(m => m.role === 'user').length,
      preview: batch ? { id: batch.id, count: batch.candidates.length, title: batch.candidates[0] && batch.candidates[0].title || '这段记忆还可以补充', summary: batch.candidates[0] && batch.candidates[0].summary || '可以核对或手动补充故事。' } : null,
      saveState: this.data.saveFailed ? '保存失败，请重试' : this._draftDirty ? '正在保存…' : '已保存到本机' }, ['messages']);
    if (this._followTail !== false && Object.keys(changed).some(key => key === 'preview' || key === 'messages' || key.startsWith('messages['))) this.scrollLatest();
  },
  editDraft(e) {
    if (!e.detail.value.trim()) this._draftSources = [];
    this.setData({ draft: e.detail.value, hasDraft: !!e.detail.value.trim(), voiceDraftCount: this._draftSources.length, voiceHint: '', saveState: this.data.saveFailed ? '保存失败，请重试' : '正在保存…' }); this._draftDirty = true;
    clearTimeout(this._draftTimer);
    if (wx.enableAlertBeforeUnload) wx.enableAlertBeforeUnload({ message: '回答尚未保存，请确认保存成功后离开。' });
    this._draftTimer = setTimeout(() => this.flushDraft(), 650);
  },
  flushDraft() {
    clearTimeout(this._draftTimer);
    if (!this._id || !this._draftDirty) return true;
    try {
      this.assertContext(); this._repo.saveGuidedDraft(this._id, this.data.draft, this._draftSources); this._draftDirty = false; unsaved.delete(this._id);
      if (wx.disableAlertBeforeUnload) wx.disableAlertBeforeUnload();
      this.setData(Object.assign({ saveState: '已保存到本机', saveFailed: false }, this.data.saveFailed ? { error: '' } : {})); return true;
    } catch (e) { unsaved.set(this._id, { draft: this.data.draft, sources: this._draftSources.slice() }); this.setData({ error: e.message, saveFailed: true, saveState: '保存失败，请重试' }); return false; }
  },
  retrySave() { if (this.flushDraft()) this.reload(); },
  flush(explicit) {
    if (!this.flushDraft()) return null;
    try {
      this.assertContext(); const record = this._repo.read().records.find(r => r.id === this._id);
      if (explicit && record.currentText.trim()) this._repo.saveRecord(record.id, { currentText: record.currentText }, true);
      this.reload(); return this._record;
    } catch (e) { this.setData({ error: e.message }); return null; }
  },
  submitDraft() {
    if (!this.data.draft.trim()) return true;
    if (!this.flushDraft()) return false;
    try {
      this.assertContext(); const record = this._repo.read().records.find(r => r.id === this._id);
      if (isPauseRequest(this.data.draft)) {
        this._repo.saveGuidedDraft(this._id, ''); this._draftSources = []; this.setData({ draft: '', hasDraft: false, voiceDraftCount: 0, error: '', notice: '好的，先讲到这里。已经保存到本机，随时可以回来继续。' }); this.reload(); return true;
      }
      this._followTail = true;
      this._repo.appendGuidedAnswer(this._id, this.data.draft, record.guidance.version, this._draftSources);
      this._draftSources = [];
      this.setData({ draft: '', hasDraft: false, voiceDraftCount: 0, voiceHint: '', error: '', notice: '', canManualOrganize: false }); this.reload(); return true;
    } catch (e) { this.setData({ error: e.message }); return false; }
  },
  async send() {
    if (this.data.asking || this.data.extracting || this.data.voiceBusy || !this.data.draft.trim()) return;
    const paused = isPauseRequest(this.data.draft);
    if (this.submitDraft() && !paused) await this.ask();
  },
  skipQuestion() {
    if (!this.data.asking) return;
    ++this._epoch;
    if (this._followup) this._followup.abort(); this._followup = null;
    this.setData({ asking: false });
    try {
      this.assertContext(); this.basicQuestion(this._repo.read().records.find(r => r.id === this._id)); this.reload();
      this.setData({ notice: '已跳过这次等待，可以接着讲，也可以整理故事。' });
    } catch (e) { this.setData({ error: e.message }); }
  },
  basicQuestion(record) {
    const question = nextQuestion(record);
    if (question) this._repo.appendGuidedQuestion(record.id, question, record.guidance.version, 'basic');
    else this.setData({ notice: '这一段已经聊了不少。可以继续补充，也可以整理成故事。' });
  },
  async ask() {
    if (this.data.asking || this.data.extracting || this.data.voiceBusy || !this._id) return;
    let record;
    try {
      this.assertContext(); record = this._repo.read().records.find(r => r.id === this._id);
      if (!record.guidance.smart) { this.basicQuestion(record); this.reload(); return; }
    } catch (e) { this.setData({ error: e.message }); return; }
    const epoch = ++this._epoch;
    this.setData({ asking: true, error: '', notice: '' });
    try {
      this._followup = api.guide({ recordId: record.id, person: { name: this.data.person.name, birthYear: this.data.person.birthYear, bio: this.data.person.bio },
        topic: record.guidance.topic, guidanceVersion: record.guidance.version, messages: record.guidance.messages.map(m => ({ role: m.role, content: m.content })) });
      const reply = await this._followup;
      if (!this._active || epoch !== this._epoch) return;
      this.assertContext();
      if (!this._repo.read().records.find(r => r.id === record.id).guidance.smart) { this.reload(); return; }
      if (reply.guidanceVersion !== record.guidance.version) throw new Error('追问关联的对话版本不正确');
      this._repo.appendGuidedQuestion(record.id, reply.question, record.guidance.version, 'ai'); this.reload();
    } catch (e) {
      if (!this._active || epoch !== this._epoch) return;
      try {
        this.assertContext(); const current = this._repo.read().records.find(r => r.id === this._id);
        if (current.guidance.version === record.guidance.version) { this.basicQuestion(current); this.reload(); }
        this.setData({ notice: '智能追问暂不可用，已使用基础引导。你的讲述已保留。' });
      } catch (failure) { this.setData({ error: failure.message }); }
    } finally {
      if (epoch === this._epoch) { this._followup = null; if (this._active) this.setData({ asking: false }); }
    }
  },
  async toggleSmart() {
    if (this.data.asking || this.data.extracting || this.data.voiceBusy || !this._id) return;
    const enabled = !this.data.smart;
    if (enabled) {
      const result = await modal({ title: '开启智能追问', content: '开启后，每次发送回答或换个问题，会将本段已发送的对话与当前人物资料发送给千问，生成下一句追问。未发送的文字不会发送。你可以随时关闭，继续用基础引导。', confirmText: '开启', cancelText: '暂不开启' });
      if (!result.confirm || !this._active) return;
    }
    try { this.assertContext(); this._repo.setGuidedSmart(this._id, enabled); this.reload(); this.setData({ notice: enabled ? '智能追问已开启，从下一次回答开始。' : '已切换基础引导，记录和保存照常可用。' }); }
    catch (e) { this.setData({ error: e.message }); }
  },
  save() { if (this.flush(false)) wx.showToast({ title: '讲述已保存', icon: 'success' }); },
  more() {
    if (this.data.asking || this.data.extracting || this.data.voiceBusy || !this._id) return;
    wx.showActionSheet({ itemList: ['先存下来', this.data.smart ? '关闭智能追问' : '开启智能追问', '查看原文与原声', this.data.voiceControl === 'hold' ? '改用点击录音' : '改用按住说话', '调整阅读字号'], success: result => {
      if (!this._active) return;
      if (result.tapIndex === 0) this.save();
      else if (result.tapIndex === 1) this.toggleSmart();
      else if (result.tapIndex === 2) this.detail();
      else if (result.tapIndex === 4) this.chooseReadingSize();
      else if (result.tapIndex === 3) this.chooseVoiceControl({ currentTarget: { dataset: { control: this.data.voiceControl === 'hold' ? 'tap' : 'hold' } } });
    } });
  },
  startTopic(event) {
    if (this.data.answerCount || this.data.hasDraft || this.data.voiceBusy) return;
    const topic = TOPICS.find(t => t.id === event.currentTarget.dataset.topic); if (!topic) return;
    openPage(this, { replace: true, url: '/pages/guided/index?topic=' + topic.id + (this.data.voiceMode ? '&input=voice' : '') });
  },
  newConversation() {
    if (this.data.asking || this.data.extracting || this.data.voiceBusy || !this.flush(false)) return;
    wx.showActionSheet({ itemList: TOPICS.map(topic => topic.label), success: result => {
      const topic = TOPICS[result.tapIndex]; if (!this._active || !topic) return;
      openPage(this, { replace: true, url: '/pages/guided/index?topic=' + topic.id });
    } });
  },
  async organize() {
    if (this.data.asking || this.data.extracting || this.data.voiceBusy) return;
    if (!this.data.draft.trim() && this.data.preview) { this.review(); return; }
    if (!this.submitDraft()) return;
    if (!this.data.text.trim()) { this.setData({ error: '先讲一句你想留下的话，再整理故事。' }); return; }
    return this.extract();
  },
  async extract() {
    if (this.data.asking || this.data.extracting || this.data.voiceBusy || !this.data.text.trim()) return;
    const record = this.flush(true); if (!record) return;
    const epoch = ++this._epoch;
    this.setData({ extracting: true, error: '', canManualOrganize: false });
    try {
      this._request = api.extract({ recordId: record.id, text: record.currentText, inputVersion: record.inputVersion, person: { name: this.data.person.name, birthYear: this.data.person.birthYear, bio: this.data.person.bio } });
      const result = await this._request;
      if (!this._active || epoch !== this._epoch) return;
      this.assertContext();
      if (result.inputVersion !== record.inputVersion) throw new Error('整理结果关联的版本不正确，请重试');
      this._repo.storeBatch(record.id, record.inputVersion, record.currentText, result.events, false); this.reload();
      this.setData({ scrollTarget: 'story-preview', notice: '故事草稿已整理，请核对后再入馆。' });
      this.scrollLatest();
    } catch (e) { if (this._active && epoch === this._epoch) this.setData({ error: e.message, canManualOrganize: true }); }
    finally { if (epoch === this._epoch) { this._request = null; if (this._active) this.setData({ extracting: false }); } }
  },
  manualOrganize() { if (this.data.asking || this.data.extracting || this.data.voiceBusy || !this.submitDraft()) return; return base.manualOrganize.call(this); },
  source(e) { openPage(this, { url: '/pages/record-detail/index?id=' + e.currentTarget.dataset.id }); },
  review() { if (this.data.preview) openPage(this, { url: '/pages/confirm/index?id=' + this.data.preview.id }); },
  cleanup() {
    this.cleanupInlineVoice();
    this.flushDraft(); this._active = false; this._epoch++;
    if (this._followup) this._followup.abort(); if (this._request) this._request.abort();
    this._followup = null; this._request = null; clearTimeout(this._draftTimer); clearTimeout(this._viewportTimer);
    this.setData({ asking: false, extracting: false, keyboardOpen: false, viewportHeight: this._windowHeight || 0 });
  },
  onHide() { this.cleanup(); }, onUnload() { this.cleanup(); }
})));
