const { openPage } = require('../../utils/navigation');
const { readablePage } = require('../../services/reading');
const { getRepository } = require('../../services/repository');
const { createPlayer } = require('../../services/audio');
const { guard, recordView, openRecord } = require('../../utils/page');
const { updateView } = require('../../utils/view');
Page(readablePage({
  data: { person: null, record: null, batches: [], nodes: [], sources: [], sourceCount: 0, hasMoreSources: false, showOriginal: false, originalText: '', playing: false, loadingAudio: false, error: '' },
  beforeDeleteRecord() {
    clearTimeout(this._draftTimer);
    if (this._player) this._player.stop();
    this.setData({ playing: false });
  },
  recordDeleted() { this._id = null; this._dirty = false; this.setData({ record: null }); },
  onLoad(q) { this._id = q.id; this._focusSources = q.sources === '1'; },
  onReady() { if (this._focusSources && this.data.sourceCount && wx.pageScrollTo) wx.pageScrollTo({ selector: '#source-list', duration: 0 }); },
  onShow() {
    this._active = true; this.reload();
    this._player = createPlayer(playing => { if (this._active) this.setData({ playing }); }, e => { if (this._active) this.setData({ error: e.message }); });
  },
  reload() {
    try {
      const s = guard(); if (!s) return; const record = s.records.find(r => r.id === this._id); if (!record) throw new Error('记录不存在');
      this._record = record; const view = recordView(record);
      const batches = s.batches.filter(b => b.recordId === record.id).reverse().map(b => ({ id: b.id, candidateCount: b.candidates.length, stale: b.inputVersion !== record.inputVersion || b.inputTextSnapshot !== record.currentText, label: b.confirmedAt ? '已处理' : '待确认' }));
      this._sources = s.records.filter(r => r.guidanceParent && r.guidanceParent.recordId === record.id && r.audioPath).sort((a, b) => a.createdAt - b.createdAt).map(r => ({ id: r.id, duration: Math.round(r.audioDuration / 1000), preview: (r.currentText || '原声已保留，尚未转成文字。').slice(0, 60) }));
      updateView(this, { person: s.person, record: { id: record.id, sourceType: record.sourceType, guidance: !!record.guidance, currentText: record.currentText, audioPath: record.audioPath, audioDuration: record.audioDuration, displayTitle: view.displayTitle, statusLabel: view.statusLabel, dateLabel: view.dateLabel, hasOriginal: record.originalText !== null },
        audioLocation: String(record.audioPath).startsWith('cloud://') ? '原声已备份到云端' : '原声保存在这台手机', hasDraft: !!(record.guidance && record.guidance.draft.trim()), originalText: this.data.showOriginal ? record.originalText || '' : '', batches, nodes: s.events.filter(e => e.recordId === record.id).map(e => ({ id: e.id, title: e.title, status: e.status, timeRaw: e.time.raw || '时间待补充' })), error: '' });
      this.renderSources();
    } catch (e) { this.setData({ error: e.message }); }
  },
  edit() { if (this.data.record.guidance) openPage(this, { url: '/pages/guided/index?id=' + this._id }); else openRecord(this._id, this.data.record.sourceType, this); },
  batch(e) { openPage(this, { url: '/pages/confirm/index?id=' + e.currentTarget.dataset.id }); },
  node(e) { openPage(this, { url: '/pages/event-detail/index?id=' + e.currentTarget.dataset.id }); },
  toggleOriginal() { const showOriginal = !this.data.showOriginal; this.setData({ showOriginal, originalText: showOriginal ? this._record.originalText || '' : '' }); },
  renderSources() { const limit = this._sourceLimit || 10; updateView(this, { sources: (this._sources || []).slice(0, limit), sourceCount: (this._sources || []).length, hasMoreSources: (this._sources || []).length > limit }, ['sources']); },
  moreSources() { this._sourceLimit = (this._sourceLimit || 10) + 10; this.renderSources(); },
  source(e) { if ((this._sources || []).some(r => r.id === e.currentTarget.dataset.id)) openPage(this, { url: '/pages/record-detail/index?id=' + e.currentTarget.dataset.id }); },
  async play() { if (this.data.loadingAudio) return; if (this.data.playing) { this._player.stop(); return; } const epoch = this._playEpoch || 0; this.setData({ loadingAudio: true, error: '' }); try { await this._player.play(this.data.record.audioPath); } catch (e) { if (this._active && epoch === (this._playEpoch || 0)) this.setData({ error: e.message }); } finally { if (this._active && epoch === (this._playEpoch || 0)) this.setData({ loadingAudio: false }); } },
  cleanup() { this._active = false; this._playEpoch = (this._playEpoch || 0) + 1; if (this._player) { this._player.destroy(); this._player = null; } this.setData({ playing: false, loadingAudio: false }); },
  onHide() { this.cleanup(); }, onUnload() { this.cleanup(); }
}));
