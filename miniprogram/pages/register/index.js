const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
Page(readablePage({
  data: { creating: false, genders: ['未填写','男','女'], genderIndex: 0, error: '', busy: false },
  onShow() {
    const session = account.snapshot();
    if (!session) wx.reLaunch({ url: '/pages/login/index' });
    else if (session.personId) wx.reLaunch({ url: '/pages/life/index' });
  },
  join() { wx.navigateTo({ url: '/pages/family-join/index' }); },
  create() { this.setData({ creating: true, error: '' }); },
  gender(e) { this.setData({ genderIndex: Number(e.detail.value) }); },
  async register(e) {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try {
      const v = e.detail.value, name = (v.personName || '').trim(), birthDate = (v.birthDate || '').trim();
      if (!name || !v.familyName.trim()) throw new Error('请填写姓名和家庭名称');
      await account.completeOnboarding({ ...v, personName: name, nickname: name, birthDate, birthYear: birthDate.slice(0,4), gender: ['', 'male','female'][this.data.genderIndex] });
      wx.reLaunch({ url: '/pages/life/index' });
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  },
  back() { this.setData({ creating: false }); }
}));
