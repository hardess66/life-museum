const { readablePage } = require('../../services/reading');
const { openPage } = require('../../utils/navigation');
const { modal } = require('../../utils/page');
const { graph } = require('../../services/relationshipGraph');
const account = require('../../services/account');
Page(readablePage({
  data: { families: [], people: [], familyId: '', selectedId: '', selectedName: '', nodes: [], edges: [], nearby: [], size: 340, scale: 1, loading: false, busy: false, error: '', editing: false, sourceIndex: 0, targetIndex: 1, label: '', canEdit: false },
  async onShow() {
    if (!account.snapshot()) { wx.reLaunch({ url: '/pages/login/index' }); return; }
    this.render(); this.setData({ loading: true, error: '' });
    try { await account.refresh(); this.render(); } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ loading: false }); }
  },
  render() {
    const s = account.snapshot(); if (!s) return;
    const f = s.families.find(f => f.id === this.data.familyId) || s.families.find(f => f.id === s.familyId) || s.families[0];
    if (!f) { wx.navigateTo({ url: '/pages/family/index' }); return; }
    const selectedId = f.people.some(p => p.id === this.data.selectedId) ? this.data.selectedId : '';
    this._relations = f.relations || [];
    const result = graph(f.people, this._relations, selectedId);
    this.setData({ families: s.families, familyId: f.id, familyName: f.name, people: f.people, selectedId, selectedName: (f.people.find(p => p.id === selectedId) || {}).name || '', canEdit: f.role !== 'viewer', scrollOffset: Math.max(0, (result.size * this.data.scale - 320) / 2), ...result });
  },
  familyChange(e) { if (this.data.busy) return; this.setData({ familyId: this.data.families[Number(e.detail.value)].id, selectedId: '', editing: false, scale: 1 }); this.render(); },
  select(e) { this.setData({ selectedId: e.currentTarget.dataset.id, scale: 1 }); this.render(); },
  all() { this.setData({ selectedId: '', scale: 1 }); this.render(); },
  zoom(e) { this.setData({ scale: Math.max(0.4, Math.min(1.8, this.data.scale + Number(e.currentTarget.dataset.step))) }); },
  family() { openPage(this, { url: '/pages/family/index' }); },
  addPerson() { openPage(this, { url: '/pages/profile/index?create=1&familyId=' + this.data.familyId }); },
  edit(e) {
    const relation = this._relations.find(r => r.id === e.currentTarget.dataset.id);
    const people = this.data.people;
    this.setData({ editing: true, editingExisting: !!relation, error: '', sourceIndex: relation ? people.findIndex(p => p.id === relation.source) : Math.max(0, people.findIndex(p => p.id === this.data.selectedId)), targetIndex: relation ? people.findIndex(p => p.id === relation.target) : 0, label: relation ? relation.label : '' });
    if (!relation && this.data.sourceIndex === this.data.targetIndex) this.setData({ targetIndex: this.data.sourceIndex === 0 ? 1 : 0 });
    wx.nextTick(() => wx.pageScrollTo({ selector: '#relation-form', duration: 250 }));
  },
  cancel() { if (!this.data.busy) this.setData({ editing: false }); },
  choosePerson(e) { this.setData({ [e.currentTarget.dataset.field]: Number(e.detail.value) }); },
  input(e) { this.setData({ label: e.detail.value }); },
  async save() {
    if (this.data.busy) return;
    const a = this.data.people[this.data.sourceIndex], b = this.data.people[this.data.targetIndex], label = this.data.label.trim();
    if (!a || !b || a.id === b.id || !label) { this.setData({ error: '请选择两个不同人物，并填写关系' }); return; }
    await this.change({ source: a.id, target: b.id, label });
  },
  async remove(e) {
    if (this.data.busy) return;
    const r = this._relations.find(r => r.id === e.currentTarget.dataset.id); if (!r) return;
    const answer = await modal({ title: '删除这条关系？', content: '仅删除人物间的连线，人物和故事会保留。', confirmColor: '#B42318' });
    if (answer.confirm) await this.change({ source: r.source, target: r.target, remove: true });
  },
  async change(input) {
    this.setData({ busy: true, error: '' });
    try { await account.setRelation({ familyId: this.data.familyId, ...input }); this.setData({ editing: false }); this.render(); }
    catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  },
  async stories() {
    if (this.data.busy || !this.data.selectedId) return;
    this.setData({ busy: true, error: '' });
    try { await account.select(this.data.familyId, this.data.selectedId); wx.switchTab({ url: '/pages/museum/index' }); }
    catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  }
}));
