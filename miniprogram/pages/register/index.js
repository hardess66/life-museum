const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
Page(readablePage({
  data: { nickname: '', familyName: '我们这一家', personName: '', birthYear: '', onboardingBusy: false, error: '' },
  onShow() {
    const session = account.snapshot();
    if (!session) { wx.reLaunch({ url: '/pages/login/index' }); return; }
    // 已建档但首次同步失败时留在表单允许幂等重试，避免两个页面互相跳转。
    if (session.familyId && session.personId) wx.switchTab({ url: '/pages/life/index' });
  },
  onboardingInput(e) {
    const field = e.currentTarget.dataset.field;
    if (['nickname', 'familyName', 'personName', 'birthYear'].includes(field)) this.setData({ [field]: e.detail.value });
  },
  async register(e) {
    if (this.data.onboardingBusy) return;
    const input = { nickname: this.data.nickname, familyName: this.data.familyName, personName: this.data.personName, birthYear: this.data.birthYear, ...(e && e.detail && e.detail.value || {}) };
    this.setData({ ...input, onboardingBusy: true, error: '' });
    try {
      if (!String(input.nickname || '').trim()) throw new Error('请先填写你的账号昵称');
      if (!String(input.familyName || '').trim()) throw new Error('请给家族记忆册起个名字');
      if (!String(input.personName || '').trim()) throw new Error('请填写第一位故事主人的称呼');
      await account.completeOnboarding(input);
      wx.switchTab({ url: '/pages/life/index' });
    } catch (error) { this.setData({ error: error.message || '暂时无法完成，请重试' }); wx.pageScrollTo({ scrollTop: 0, duration: 200 }); }
    finally { this.setData({ onboardingBusy: false }); }
  },
  logout() { account.logout(); wx.reLaunch({ url: '/pages/login/index?manual=1' }); }
}));
