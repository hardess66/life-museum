const { openPage } = require('../../utils/navigation');
const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
const { uid } = require('../../services/repository');
const { modal } = require('../../utils/page');
Page(readablePage({
  data: { families: [], family: null, name: '', nickname: '', familyName: '我们这一家', personName: '', birthYear: '', onboardingBusy: false, creating: false, showCreate: false, error: '', loading: false, switching: '', hasLegacy: false },
  onShow() { return this.reload(); },
  async reload() {
    const current = account.snapshot();
    if (!current) { wx.reLaunch({ url: '/pages/login/index' }); return; }
    if (Array.isArray(current.families) && !current.families.length) { wx.reLaunch({ url: '/pages/register/index' }); return; }
    this.setData({ loading: true, error: '' });
    try {
      // 缓存不完整时先重新获取，不能把读取失败当成首次注册。
      try { this.renderCatalog(); } catch (ignored) {}
      await account.refresh(); this.renderCatalog();
    } catch (e) { this.setData({ error: e.message || '加载失败，请重试' }); }
    finally { this.setData({ loading: false }); }
  },
  renderCatalog() {
    const s = account.snapshot(); if (!s) return;
    if (!Array.isArray(s.families) || !s.user || s.families.some(f => !f || !Array.isArray(f.people) || f.people.some(p => !p || typeof p.name !== 'string'))) {
      throw new Error('家族资料暂未读取完整，请重新连接。已有故事不会因此被删除。');
    }
    const selected = s.families.find(x => x.id === this._familyId) || s.families.find(x => x.id === s.familyId) || s.families[0] || null;
    const family = selected ? { ...selected, people: selected.people.map(p => ({ ...p, initial: p.name.slice(0, 1) })) } : null;
    this._familyId = family && family.id;
    this.setData({ families: s.families, family, nickname: this.data.nickname || s.user.nickname || '' });
    let hasLegacy = false; try { hasLegacy = !!account.legacy(); } catch (e) {} this.setData({ hasLegacy });
  },
  family(e) { this._familyId = e.currentTarget.dataset.id; this.renderCatalog(); },
  onboardingInput(e) { const field = e.currentTarget.dataset.field; if (['nickname', 'familyName', 'personName', 'birthYear'].includes(field)) this.setData({ [field]: e.detail.value }); },
  async register(e) {
    if (this.data.onboardingBusy || this.data.loading) return;
    // form submit 直接取原生昵称输入框的值，兼容微信昵称建议填写后未触发 bindinput。
    const input = { nickname: this.data.nickname, familyName: this.data.familyName, personName: this.data.personName, birthYear: this.data.birthYear, ...(e && e.detail && e.detail.value || {}) };
    this.setData({ ...input, onboardingBusy: true, error: '' });
    try {
      if (!String(input.nickname || '').trim()) throw new Error('请先填写你的账号昵称');
      if (!String(input.familyName || '').trim()) throw new Error('请给家族记忆册起个名字');
      if (!String(input.personName || '').trim()) throw new Error('请填写第一位故事主人的称呼');
      await account.completeOnboarding(input);
      wx.switchTab({ url: '/pages/life/index' });
    } catch (error) { this.setData({ error: error.message || '暂时无法完成，请重试' }); }
    finally { this.setData({ onboardingBusy: false }); }
  },
  name(e) { this.setData({ name: e.detail.value }); },
  toggleCreate() { this.setData({ showCreate: !this.data.showCreate }); },
  async create() {
    if (this.data.creating) return; this.setData({ creating: true, error: '' });
    this._createRequest = this._createRequest || uid('request');
    try { this._familyId = await account.createFamily(this.data.name, this._createRequest); this._createRequest = null; this.setData({ name: '', showCreate: false }); this.renderCatalog(); }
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
  async logout() { const r = await modal({ title: '退出登录？', content: '本机草稿按账号隔离保留，下次登录可继续。' }); if (r.confirm) { account.logout(); wx.reLaunch({ url: '/pages/login/index?manual=1' }); } }
}));
