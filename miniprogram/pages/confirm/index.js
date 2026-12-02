const { readablePage } = require('../../services/reading');
const { getRepository, uid, emptyTime } = require('../../services/repository');
const { guard, modal, openRecord } = require('../../utils/page');
const { validateEvent, formatTime } = require('../../utils/events');
Page(readablePage({
  data: { person: null, batch: null, candidates: [], expanded: {}, selectedCount: 0, scrollTarget: '', invalidId: '', validationError: '', stale: false, busy: false, error: '', saved: '草稿已保存本机' },
  onLoad(q) { this._id = q.id; this.reload(); },
  reload() {
    try {
      const s = guard(); if (!s) return;
      this._repo = getRepository(); this._dirty = false;
      const b = s.batches.find(x => x.id === this._id); if (!b) throw new Error('整理批次不存在');
      const r = s.records.find(x => x.id === b.recordId);
      const candidates = b.candidates;
      const target = r.targetEventId && s.events.find(e => e.id === r.targetEventId);
      this.setData({ person: s.person, batch: b, candidates, candidateTimeLabels: candidates.map(c => formatTime(c.time)), selectedCount: candidates.filter(item => item.selected).length, stale: r.inputVersion !== b.inputVersion || r.currentText !== b.inputTextSnapshot, record: r, targetTitle: target ? target.title : '', isSupplement: !!r.targetEventId, error: '', saved: '草稿已保存本机' });
    } catch (e) { this.setData({ error: e.message }); }
  },
  toggleEdit(e) {
    if (this.data.busy || !this.persist()) return;
    const { id, section } = e.currentTarget.dataset;
    this.setData({ expanded: { ...this.data.expanded, [id]: this.data.expanded[id] === section ? false : section } });
  },
  finishEdit(e) {
    if (this.data.busy || !this.persist()) return;
    this.setData({ expanded: { ...this.data.expanded, [e.currentTarget.dataset.id]: false } });
  },
  scrollStory(id) {
    wx.nextTick(() => wx.pageScrollTo({ selector: '#story-' + id, duration: 200 }));
  },
  change(e) { if (this.data.busy) return; const candidates = this.data.candidates.slice(); candidates[e.currentTarget.dataset.index] = e.detail.value; this.update(candidates); },
  select(e) { if (this.data.busy) return; const candidates = this.data.candidates.slice(); const index = e.currentTarget.dataset.index; candidates[index] = Object.assign({}, candidates[index], { selected: !candidates[index].selected }); this.update(candidates); },
  update(candidates) { this._dirty = true; this.setData({ candidates, candidateTimeLabels: candidates.map(c => formatTime(c.time)), selectedCount: candidates.filter(item => item.selected).length, saved: '正在保存…' }); clearTimeout(this._timer); this._timer = setTimeout(() => this.persist(), 500); },
  persist() {
    clearTimeout(this._timer); if (!this.data.batch || this.data.batch.confirmedAt || this.data.stale) return true;
    try {
      if (!this._dirty) return true;
      const b = this._repo.saveCandidates(this._id, this.data.candidates); this._dirty = false;
      this.setData({ batch: b, saved: '草稿已保存本机', error: '' }); return true;
    } catch (e) { this.setData({ error: e.message, saved: '保存失败，请重试' }); return false; }
  },
  manual() {
    if (this.data.busy || this.data.candidates.length >= 30) return;
    const candidates = this.data.candidates.slice();
    candidates.push({ id: uid('candidate'), manual: true, title: '', time: emptyTime(), location: null, type: '其他', people: [], summary: '', evidenceQuote: this.data.batch.inputTextSnapshot.slice(0, 300), issues: ['这是你手动填写的故事，请核对原话。'], selected: true, status: 'pending' }); this.update(candidates);
    const id = candidates[candidates.length - 1].id;
    this.setData({ expanded: { ...this.data.expanded, [id]: 'all' }, scrollTarget: '' });
    this.scrollStory(id);
  },
  async submitContribution() {
    if (this.data.busy || !this.persist()) return;
    this.setData({ busy: true, error: '' });
    try { await getRepository().sync(); wx.showToast({ title: '已提交，待入馆' }); wx.navigateBack(); }
    catch (e) { this.setData({ error: e.message }); } finally { this.setData({ busy: false }); }
  },
  async confirm() {
    if (this.data.busy || this.data.stale || !this.data.selectedCount || !this.persist()) return;
    for (let index = 0; index < this.data.candidates.length; index++) {
      const item = this.data.candidates[index]; if (!item.selected) continue;
      try { validateEvent(item, this.data.batch.inputTextSnapshot); }
      catch (e) {
        this.setData({ expanded: { ...this.data.expanded, [item.id]: 'all' }, invalidId: item.id, validationError: e.message, error: '第 ' + (index + 1) + ' 段故事还需修改，已为你展开。', scrollTarget: '' });
        this.scrollStory(item.id);
        return;
      }
    }
    this.setData({ invalidId: '', validationError: '', busy: true, error: '' });
    try {
      const s = getRepository().read();
      const old = s.events.filter(e => e.recordId === this.data.batch.recordId && e.status === 'confirmed' && e.batchId !== this._id);
      let replace = false;
      if (old.length && !this.data.batch.restore && !this.data.isSupplement) {
        const result = await modal({ title: '更新这次讲述的故事？', content: '原来收入的 ' + old.length + ' 段故事将撤回，换成本次选中的故事。其他讲述不受影响，原文和旧版本仍会保留。', confirmText: '确认更新' });
        if (!result.confirm) return; replace = true;
      }
      const events = await getRepository().commit('confirmBatch', this._id, replace);
      wx.showToast({ title: this.data.isSupplement ? '已补充到原故事' : events.length + ' 段故事已入馆' }); wx.reLaunch({ url: '/pages/museum/index' });
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  },
  later() { if (this.persist()) { wx.navigateBack({ delta: 1, fail: () => wx.reLaunch({ url: '/pages/life/index' }) }); } },
  editRecord() { openRecord(this.data.record.id, this.data.record.sourceType, this); },
  museum() { wx.reLaunch({ url: '/pages/museum/index' }); },
  onHide() { this.persist(); }, onUnload() { this.persist(); }
}));
