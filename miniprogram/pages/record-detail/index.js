const { openPage } = require('../../utils/navigation');
const { readablePage } = require('../../services/reading');
const { getRepository } = require('../../services/repository');
const { createPlayer } = require('../../services/audio');
const { guard, recordView, openRecord } = require('../../utils/page');
Page(readablePage({
  data: { person: null, record: null, batches: [], nodes: [], playing: false, error: '' },
  onLoad(q) { this._id = q.id; },
  onShow() {
    this._active = true; this.reload();
    this._player = createPlayer(playing => { if (this._active) this.setData({ playing }); }, e => { if (this._active) this.setData({ error: e.message }); });
  },
  reload() {
    try {
      const s = guard(); if (!s) return; const record = s.records.find(r => r.id === this._id); if (!record) throw new Error('记录不存在');
      const batches = s.batches.filter(b => b.recordId === record.id).reverse().map(b => Object.assign({}, b, { stale: b.inputVersion !== record.inputVersion || b.inputTextSnapshot !== record.currentText, label: b.confirmedAt ? '已处理' : '待确认' }));
      this.setData({ person: s.person, record: recordView(record), batches, nodes: s.events.filter(e => e.recordId === record.id), error: '' });
    } catch (e) { this.setData({ error: e.message }); }
  },
  edit() { if (this.data.record.guidance) openPage(this, { url: '/pages/guided/index?id=' + this._id }); else openRecord(this._id, this.data.record.sourceType, this); },
  batch(e) { openPage(this, { url: '/pages/confirm/index?id=' + e.currentTarget.dataset.id }); },
  node(e) { openPage(this, { url: '/pages/event-detail/index?id=' + e.currentTarget.dataset.id }); },
  async play() { if (this.data.playing) { this._player.stop(); return; } try { await this._player.play(this.data.record.audioPath); } catch (e) { this.setData({ error: e.message }); } },
  cleanup() { this._active = false; if (this._player) { this._player.destroy(); this._player = null; } this.setData({ playing: false }); },
  onHide() { this.cleanup(); }, onUnload() { this.cleanup(); }
}));
