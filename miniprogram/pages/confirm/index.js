const { readablePage } = require('../../services/reading');
const { getRepository, uid, emptyTime } = require('../../services/repository');
const { guard, notify, modal, openRecord } = require('../../utils/page');
Page(readablePage({
  data: { person: null, batch: null, candidates: [], stale: false, busy: false, error: '', saved: '已保存在本机' },
  onLoad(q) { this._id = q.id; this.reload(); },
  reload() {
    try {
      const s = guard(); if (!s) return;
      const b = s.batches.find(x => x.id === this._id); if (!b) throw new Error('整理批次不存在');
      const r = s.records.find(x => x.id === b.recordId);
      this.setData({ person: s.person, batch: b, candidates: b.candidates, stale: r.inputVersion !== b.inputVersion || r.currentText !== b.inputTextSnapshot, record: r, error: '' });
    } catch (e) { this.setData({ error: e.message }); }
  },
  change(e) { const candidates = this.data.candidates.slice(); candidates[e.currentTarget.dataset.index] = e.detail.value; this.update(candidates); },
  select(e) { const candidates = this.data.candidates.slice(); const index = e.currentTarget.dataset.index; candidates[index] = Object.assign({}, candidates[index], { selected: !candidates[index].selected }); this.update(candidates); },
  update(candidates) { this.setData({ candidates, saved: '尚未保存' }); clearTimeout(this._timer); this._timer = setTimeout(() => this.persist(), 500); },
  persist() {
    clearTimeout(this._timer); if (!this.data.batch || this.data.batch.confirmedAt || this.data.stale) return true;
    try { const b = getRepository().saveCandidates(this._id, this.data.candidates); this.setData({ batch: b, saved: '已保存在本机', error: '' }); return true; }
    catch (e) { this.setData({ error: e.message, saved: '保存失败，请重试' }); return false; }
  },
  manual() {
    const candidates = this.data.candidates.slice();
    candidates.push({ id: uid('candidate'), manual: true, title: '', time: emptyTime(), location: null, type: '其他', people: [], summary: '', evidenceQuote: this.data.batch.inputTextSnapshot.slice(0, 300), issues: ['此节点由用户手动填写，请核对原文。'], selected: true, status: 'pending' }); this.update(candidates);
  },
  async confirm() {
    if (this.data.busy || this.data.stale || !this.persist()) return;
    this.setData({ busy: true, error: '' });
    try {
      const s = getRepository().read();
      const old = s.events.filter(e => e.recordId === this.data.batch.recordId && e.status === 'confirmed' && e.batchId !== this._id);
      let replace = false;
      if (old.length && !this.data.batch.restore) {
        const result = await modal({ title: '替换这条记录的已入馆节点？', content: '确认后，原有 ' + old.length + ' 个节点撤回，并使用本批勾选的节点。其他记录不受影响，原始记录及旧来源快照保留。', confirmText: '确认替换' });
        if (!result.confirm) return; replace = true;
      }
      const repository = getRepository();
      const events = repository.commit ? await repository.commit('confirmBatch', this._id, replace) : repository.confirmBatch(this._id, replace);
      wx.showToast({ title: events.length + ' 个节点已入馆' }); wx.switchTab({ url: '/pages/museum/index' });
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  },
  later() { if (this.persist()) { wx.navigateBack({ delta: 1, fail: () => wx.switchTab({ url: '/pages/life/index' }) }); } },
  editRecord() { openRecord(this.data.record.id, this.data.record.sourceType, this); },
  museum() { wx.switchTab({ url: '/pages/museum/index' }); },
  onHide() { this.persist(); }, onUnload() { this.persist(); }
}));
