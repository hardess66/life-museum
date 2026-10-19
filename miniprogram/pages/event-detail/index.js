const { openPage } = require('../../utils/navigation');
const { readablePage } = require('../../services/reading');
const { getRepository } = require('../../services/repository');
const { createPlayer } = require('../../services/audio');
const { eventView } = require('../../utils/events');
const { guard, notify, modal } = require('../../utils/page');
Page(readablePage({
  data: { person: null, event: null, editValue: null, record: null, batch: null, editing: false, playing: false, loadingAudio: false, error: '' },
  onLoad(q) { this._id = q.id; },
  onShow() { this._active = true; this.reload(); this._player = createPlayer(playing => { if (this._active) this.setData({ playing }); }, e => { if (this._active) this.setData({ error: e.message }); }); },
  reload() { try { const s = guard(); if (!s) return; const e = s.events.find(x => x.id === this._id); if (!e) throw new Error('节点不存在'); this.setData({ person: s.person, event: eventView(e), record: s.records.find(r => r.id === e.recordId), batch: s.batches.find(b => b.id === e.batchId), editing: false, error: '' }); } catch (e) { this.setData({ error: e.message }); } },
  edit() { this.setData({ editing: true, editValue: JSON.parse(JSON.stringify(this.data.event)) }); },
  toggleSources() { this.setData({ showSources: !this.data.showSources }); },
  change(e) { this.setData({ editValue: e.detail.value }); },
  save() { try { getRepository().updateEvent(this._id, this.data.editValue); this.reload(); wx.showToast({ title: '节点已更新' }); } catch (e) { this.setData({ error: e.message }); } },
  cancel() { this.setData({ editing: false, error: '' }); },
  async withdraw() {
    const result = await modal({ title: '撤回待整理', content: '此节点将从人生时间线和博物馆撤回。原始记录、来源依据与原声继续保留，可在记录详情中找到待整理候选。', confirmText: '确认撤回' });
    if (!result.confirm) return;
    try { getRepository().withdrawEvent(this._id); this.reload(); wx.showToast({ title: '已撤回待整理' }); } catch (e) { notify(e); }
  },
  source() { openPage(this, { url: '/pages/record-detail/index?id=' + this.data.event.recordId }); },
  async play() { if (this.data.loadingAudio) return; if (this.data.playing) { this._player.stop(); return; } const epoch = this._playEpoch || 0; this.setData({ loadingAudio: true, error: '' }); try { await this._player.play(this.data.record.audioPath); } catch (e) { if (this._active && epoch === (this._playEpoch || 0)) this.setData({ error: e.message }); } finally { if (this._active && epoch === (this._playEpoch || 0)) this.setData({ loadingAudio: false }); } },
  cleanup() { this._active = false; this._playEpoch = (this._playEpoch || 0) + 1; if (this._player) { this._player.destroy(); this._player = null; } this.setData({ playing: false, loadingAudio: false }); },
  onHide() { this.cleanup(); }, onUnload() { this.cleanup(); }
}));
