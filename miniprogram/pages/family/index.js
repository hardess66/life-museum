const { openPage } = require('../../utils/navigation');
const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
const { uid } = require('../../services/repository');
const { modal } = require('../../utils/page');
Page(readablePage({
  data: { families: [], family: null, name: '', creating: false, showCreate: false, error: '', loading: false, switching: '', hasLegacy: false },
  onShow() { this.reload(); },
  async reload() {
    if (!account.snapshot()) { wx.reLaunch({ url: '/pages/login/index' }); return; }
    this.render(); this.setData({ loading: true, error: '' });
    try { await account.refresh(); this.render(); } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ loading: false }); }
  },
  render() { const s = account.snapshot(); if (!s) return; const family = s.families.find(x => x.id === this._familyId) || s.families.find(x => x.id === s.familyId) || s.families[0] || null; if (family) family.people = family.people.map(p => ({ ...p, initial: p.name.slice(0, 1) })); this._familyId = family && family.id; this.setData({ families: s.families, family, showCreate: this.data.showCreate || !s.families.length, hasLegacy: !!account.legacy() }); },
  family(e) { this._familyId = e.currentTarget.dataset.id; this.render(); },
  name(e) { this.setData({ name: e.detail.value }); },
  toggleCreate() { this.setData({ showCreate: !this.data.showCreate }); },
  async create() {
    if (this.data.creating) return; this.setData({ creating: true, error: '' });
    this._createRequest = this._createRequest || uid('request');
    try { this._familyId = await account.createFamily(this.data.name, this._createRequest); this._createRequest = null; this.setData({ name: '', showCreate: false }); this.render(); }
    catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ creating: false }); }
  },
  add() { if (this.data.family) openPage(this, { url: '/pages/profile/index?create=1&familyId=' + this.data.family.id }); },
  async choose(e) {
    if (this.data.switching) return; const id = e.currentTarget.dataset.id; this.setData({ switching: id, error: '' });
    try { await account.select(this.data.family.id, id); wx.switchTab({ url: '/pages/life/index' }); }
    catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ switching: '' }); }
  },
  importLegacy() { if (this.data.family) openPage(this, { url: '/pages/sync/index?familyId=' + this.data.family.id }); },
  mine() { wx.switchTab({ url: '/pages/mine/index' }); },
  async logout() { const r = await modal({ title: '退出登录？', content: '本机草稿按账号隔离保留，下次登录可继续。' }); if (r.confirm) { account.logout(); wx.reLaunch({ url: '/pages/login/index' }); } }
}));
