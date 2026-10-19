const { openPage } = require('../../utils/navigation');
const { readablePage } = require('../../services/reading');
const { guard, modal } = require('../../utils/page');
const account = require('../../services/account');
const api = require('../../services/apiClient');
Page(readablePage({
  data: { person: null, recordsCount: 0, health: '尚未检查', checking: false, error: '', features: ['个人文集', '照片与视频藏品', '参考资料', '纸质画册'] },
  onShow() { try { const s = guard(); if (s) this.setData({ person: s.person, recordsCount: s.records.length, syncLabel: account.getRepository().status().label, error: '' }); } catch (e) { this.setData({ error: e.message }); } },
  profile() { openPage(this, { url: '/pages/profile/index' }); }, records() { openPage(this, { url: '/pages/records/index' }); },
  family() { openPage(this, { url: '/pages/family/index' }); }, sync() { openPage(this, { url: '/pages/sync/index' }); },
  placeholder(e) { openPage(this, { url: '/pages/placeholder/index?title=' + encodeURIComponent(e.currentTarget.dataset.title) }); },
  async check() { if (this.data.checking) return; this.setData({ checking: true }); try { const r = await api.health(); this.setData({ health: r.aiConfigured ? '云服务可用 · 千问已配置' : '云服务可用 · 请配置千问密钥' }); } catch (e) { this.setData({ health: e.message }); } finally { this.setData({ checking: false }); } },
  async logout() { const r = await modal({ title: '退出登录', content: '本机草稿按账号隔离保留，下次登录可继续。未同步内容不会自动出现在其他设备。' }); if (r.confirm) { account.logout(); wx.reLaunch({ url: '/pages/login/index' }); } }
}));
