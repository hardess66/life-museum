const { openPage } = require('../../utils/navigation');
const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
const { uid } = require('../../services/repository');
const { modal } = require('../../utils/page');
Page(readablePage({
  data: { families: [], family: null, name: '', creating: false, showCreate: false, error: '', loading: false, switching: '', hasLegacy: false },
  onShow() { return this.reload(); },
  async reload() {
    const current = account.snapshot();
    if (!current) { wx.reLaunch({ url: '/pages/login/index' }); return; }
    if (Array.isArray(current.families) && !current.families.length) { wx.reLaunch({ url: '/pages/register/index' }); return; }
    this.setData({ loading: true, error: '' });
    try {
      this.renderCatalog();
      await account.refresh(); this.renderCatalog();
    } catch (e) { this.setData({ error: e.message || '加载失败，请重试' }); }
    finally { this.setData({ loading: false }); }
  },
  renderCatalog() {
    const s = account.snapshot(); if (!s) return;
    const selected = s.families.find(x => x.id === this._familyId) || s.families.find(x => x.id === s.familyId) || s.families[0] || null;
    const family = selected ? { ...selected, people: selected.people.map(p => ({ ...p, initial: p.name.slice(0, 1) })) } : null;
    this._familyId = family && family.id;
    this.setData({ families: s.families, family, hasLegacy: !!account.legacy() });
  },
  family(e) { this._familyId = e.currentTarget.dataset.id; this.renderCatalog(); },
  name(e) { this.setData({ name: e.detail.value }); },
  toggleCreate() { this.setData({ showCreate: !this.data.showCreate }); },
  async create() {
    if (this.data.creating) return; this.setData({ creating: true, error: '' });
    this._createRequest = this._createRequest || uid('request');
    try { this._familyId = await account.createFamily(this.data.name, this._createRequest); this._createRequest = null; this.setData({ name: '', showCreate: false }); this.renderCatalog(); }
    catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ creating: false }); }
  },
  openFamilyPage(e) {
    const page = e.currentTarget.dataset.page;
    openPage(this, { url: '/pages/' + page + '/index?familyId=' + this.data.family.id });
  },
  join() { openPage(this, { url: '/pages/family-join/index' }); },
  collaboration() { if (this.data.family) openPage(this, { url: '/pages/collaboration/index?familyId=' + this.data.family.id }); },
  add() { if (this.data.family) openPage(this, { url: '/pages/profile/index?create=1&familyId=' + this.data.family.id }); },
  async choose(e) {
    if (this.data.switching) return; const id = e.currentTarget.dataset.id; this.setData({ switching: id, error: '' });
    try { await account.select(this.data.family.id, id); wx.reLaunch({ url: '/pages/life/index' }); }
    catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ switching: '' }); }
  },
  importLegacy() { if (this.data.family) openPage(this, { url: '/pages/sync/index?familyId=' + this.data.family.id }); },
  mine() { wx.reLaunch({ url: '/pages/mine/index' }); },
  async logout() { const r = await modal({ title: '退出登录？', content: '本机草稿按账号隔离保留，下次登录可继续。' }); if (r.confirm) { account.logout(); wx.reLaunch({ url: '/pages/login/index?manual=1' }); } }
}));
