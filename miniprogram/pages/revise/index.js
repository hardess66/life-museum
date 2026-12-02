const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
const { getRepository } = require('../../services/repository');
const { revisionTarget, editableFields } = require('../../services/storyRevision');
const { storyRevision } = require('../../services/storyLinks');
const { formatTime } = require('../../utils/events');
const { guard } = require('../../utils/page');
const { openPage } = require('../../utils/navigation');
const voice = require('../../services/guidedVoice');
const api = require('../../services/apiClient');
Page(readablePage(Object.assign({}, voice.methods, {
  data: Object.assign({}, voice.data, { draft: '', hasDraft: false, remaining: 10000, voiceMode: true, extracting: false, proposal: null, differences: [], error: '', saved: '' }),
  onLoad(query) { this._query = query; this._requestedVoiceId = query.source || null; },
  onShow() {
    this._active = true;
    try {
      const state = guard(); if (!state) return;
      if (account.active().permission !== 'owner') throw new Error('只有档案管理人可以修改正式故事');
      this._repo = getRepository(); this._personId = state.person.id;
      let r = this._id ? state.records.find(r => r.id === this._id) : this._query.id ? state.records.find(r => r.id === this._query.id) : state.records.find(r => r.correction && !r.correction.appliedAt && r.correction.eventId === this._query.event && r.correction.supplementId === (this._query.part || ''));
      if (!r && !this._query.id && !this._id) r = this._repo.createRevisionDraft(this._query.event, this._query.part || '');
      if (!r || !r.correction) throw new Error('修改草稿不存在，请从故事页重新打开');
      this._id = r.id;
      this._draftSources = r.guidance.draftSourceRecordIds || [];
      this._draftDirty = false; this._proposalDirty = false;
      this.setData({ draft: r.guidance.draft, hasDraft: !!r.guidance.draft.trim(), saved: '草稿已保存本机' });
      this.reload();
      this.setData({ voiceControl: 'tap' }); if (!r.correction.appliedAt) this.restoreInlineVoice();
    } catch (e) { this.setData({ title: '', error: e.message }); }
  },
  reload() {
    const state = this._repo.read(), r = state.records.find(r => r.id === this._id), { event, part } = revisionTarget(state, r.correction);
    this._revision = storyRevision(event); this._part = part; this._link = r.correction;
    const proposal = r.correction.proposal;
    this.setData({ title: part.title, applied: !!r.correction.appliedAt, proposal: proposal ? { ...part, ...proposal.fields } : null, stale: !!proposal && proposal.revision !== this._revision });
    this.showDifferences();
  },
  showDifferences() {
    const p = this.data.proposal, labels = { title: '标题', summary: '正文', time: '发生时间', location: '地点', type: '分类', people: '人物' };
    this.setData({ differences: p ? Object.keys(labels).filter(k => JSON.stringify(p[k]) !== JSON.stringify(this._part[k])).map(k => ({ key: k, label: labels[k], before: k === 'time' ? formatTime(this._part[k]) : (k === 'people' ? this._part[k].join('、') : this._part[k]) || '未填写', after: k === 'time' ? formatTime(p[k]) : (k === 'people' ? p[k].join('、') : p[k]) || '未填写' })) : [] });
  },
  editDraft(e) { if (this.data.extracting || this.data.applied) return; this._draftDirty = true; this._proposalDirty = false; if (!e.detail.value.trim()) this._draftSources = []; this.setData({ draft: e.detail.value, hasDraft: !!e.detail.value.trim(), proposal: null, differences: [], saved: '正在保存…' }); clearTimeout(this._timer); this._timer = setTimeout(() => this.flushDraft(), 500); },
  tapRecord() { if (!this.data.voiceBusy) this.setData({ voiceMode: true }); return voice.methods.tapRecord.call(this); },
  flush() { return this.flushDraft(); },
  flushDraft() {
    clearTimeout(this._timer); if (!this._id || this.data.applied) return false;
    try {
      if (this._draftDirty) { const saved = this._repo.saveGuidedDraft(this._id, this.data.draft, this._draftSources || []); if (!saved.correction.proposal && !this._proposalDirty) this.setData({ proposal: null, differences: [] }); }
      if (this._proposalDirty) { const p = this._repo.read().records.find(r => r.id === this._id).correction.proposal; if (!p) throw new Error('修改要求已变化，请重新生成建议'); this._repo.saveRevisionProposal(this._id, p.revision, p.instruction, editableFields(this.data.proposal)); }
      this._draftDirty = false; this._proposalDirty = false; this.setData({ saved: '草稿已保存本机' }); return true;
    } catch (e) { this.setData({ error: e.message, saved: '保存失败，请重试' }); return false; }
  },
  async propose() {
    if (this.data.extracting || this.data.voiceBusy || !this.flushDraft() || !this.data.draft.trim()) return;
    this.setData({ extracting: true, error: '', clarification: '' });
    try {
      this.reload(); const instruction = this.data.draft, revision = this._revision;
      this._request = api.revise({ recordId: this._id, instruction, revision });
      const result = await this._request; if (!this._active) return;
      if (result.fields) this._repo.saveRevisionProposal(this._id, result.revision, result.instruction, result.fields); else this.setData({ clarification: result.clarification });
      this.reload();
    } catch (e) { if (this._active) this.setData({ error: e.message }); }
    finally { this._request = null; if (this._active) this.setData({ extracting: false }); }
  },
  editProposal(e) { if (this.data.extracting) return; this._proposalDirty = true; this.setData({ proposal: e.detail.value, saved: '尚未保存' }); this.showDifferences(); clearTimeout(this._timer); this._timer = setTimeout(() => this.flushDraft(), 500); },
  toggleFineEdit() { this.setData({ fineEdit: !this.data.fineEdit }); },
  async apply() {
    if (this.data.extracting || this.data.voiceBusy || !this.data.proposal || !this.data.differences.length || !this.flushDraft()) return;
    this.setData({ extracting: true, error: '' });
    try {
      const stored = this._repo.read().records.find(r => r.id === this._id).correction.proposal;
      if (!stored) throw new Error('修改要求已变化，请重新生成');
      this._repo.saveRevisionProposal(this._id, stored.revision, stored.instruction, editableFields(this.data.proposal));
      await this._repo.commit('applyRevision', this._id);
      if (this._active) { this.reload(); wx.showToast({ title: '修改已同步' }); }
    } catch (e) { if (this._active) this.setData({ error: e.message }); }
    finally { if (this._active) this.setData({ extracting: false }); }
  },
  openStory() { openPage(this, { replace: true, url: '/pages/event-detail/index?id=' + this._link.eventId }); },
  afterLayout(fn) { wx.nextTick(fn); }, measureScroll() {}, scrollLatest() {},
  cleanup() { if (this._id && !this.data.applied) this.flushDraft(); this._active = false; this.cleanupInlineVoice(); if (this._request) this._request.abort(); this.setData({ extracting: false }); },
  onHide() { this.cleanup(); }, onUnload() { this.cleanup(); }
})));
