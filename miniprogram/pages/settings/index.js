const { readablePage, read, save } = require('../../services/reading');
const { guard, modal } = require('../../utils/page');
const account = require('../../services/account');
const api = require('../../services/apiClient');
Page(readablePage({
  data: { checking: false, health: '', error: '' },
  onShow() { try { guard(); } catch (e) { this.setData({ error: e.message }); } },
  setSmartFollowup(event) {
    const previous = read().smartFollowup;
    try { const next = save({ smartFollowup: event.detail.value }); this.setData({ smartFollowup: next.smartFollowup, error: '' }); }
    catch (e) { this.setData({ smartFollowup: previous, error: '设置未保存，请重试' }); }
  },
  async check() {
    if (this.data.checking) return;
    this.setData({ checking: true, error: '' });
    try { const result = await api.health(); this.setData({ health: result.aiConfigured ? '云服务可用 · 智能整理已配置' : '云服务可用 · 智能整理尚未配置' }); }
    catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ checking: false }); }
  },
  async logout() {
    const result = await modal({ title: '退出登录', content: '本机草稿按账号隔离保留，下次登录可继续。未同步内容不会自动出现在其他设备。' });
    if (result.confirm) { account.logout(); wx.reLaunch({ url: '/pages/login/index?manual=1' }); }
  }
}));
