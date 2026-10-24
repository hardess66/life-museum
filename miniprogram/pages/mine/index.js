const { guard, modal } = require('../../utils/page');
const account = require('../../services/account');
const api = require('../../services/apiClient');
const { readablePage } = require('../../services/reading');
const { openPage } = require('../../utils/navigation');
Page(readablePage({
  data: { person: null, recordsCount: 0, health: '尚未检查', checking: false, showService: false, error: '' },
  onShow() { try { const s = guard(); if (s) this.setData({ person: s.person, initial:s.person.name.slice(0,1), recordsCount: s.records.length, syncLabel: account.getRepository().status().label, error: '' }); } catch (e) { this.setData({ error: e.message }); } },
  toggleService() { this.setData({ showService: !this.data.showService }); },
  profile() { openPage(this, { url: '/pages/profile/index' }); }, records() { openPage(this, { url: '/pages/records/index' }); },
  family() { openPage(this, { url: '/pages/family/index' }); }, sync() { openPage(this, { url: '/pages/sync/index' }); },
  async check() { if (this.data.checking) return; this.setData({ checking: true }); try { const r = await api.health(); this.setData({ health: r.aiConfigured ? '云服务可用 · 千问已配置' : '云服务可用 · 请配置千问密钥' }); } catch (e) { this.setData({ health: e.message }); } finally { this.setData({ checking: false }); } },
  async logout() { const r = await modal({ title: '退出登录', content: '本机草稿按账号隔离保留，下次登录可继续。未同步内容不会自动出现在其他设备。' }); if (r.confirm) { account.logout(); wx.reLaunch({ url: '/pages/login/index?manual=1' }); } }
}));
