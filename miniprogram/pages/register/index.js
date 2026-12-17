const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
const haptics = require('../../utils/haptics');

Page(readablePage({
  data: {
    creating: false,
    showExtra: false,
    personName: '',
    familyName: '',
    birthDate: '',
    genders: ['未填写', '男', '女'],
    genderIndex: 0,
    error: '',
    busy: false
  },
  onShow() {
    const session = account.snapshot();
    if (!session) wx.reLaunch({ url: '/pages/login/index' });
    else if (session.personId) wx.reLaunch({ url: '/pages/life/index' });
  },
  join() {
    haptics.tap();
    wx.navigateTo({ url: '/pages/family-join/index' });
  },
  create() {
    haptics.tap();
    this.setData({ creating: true, error: '' });
  },
  back() {
    this.setData({ creating: false, error: '' });
  },
  input(e) {
    this.setData({ [e.currentTarget.dataset.field]: e.detail.value });
  },
  toggleExtra() {
    this.setData({ showExtra: !this.data.showExtra });
  },
  pickGender(e) {
    haptics.tap();
    this.setData({ genderIndex: Number(e.currentTarget.dataset.index) });
  },
  async submitCreate() {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try {
      const name = String(this.data.personName || '').trim();
      if (!name) throw new Error('请先输入您的姓名或称呼');
      const familyName = String(this.data.familyName || '').trim() || '我们这一家';
      const birthDate = String(this.data.birthDate || '').trim();
      await account.completeOnboarding({
        personName: name,
        familyName,
        nickname: name,
        birthDate,
        birthYear: birthDate.slice(0, 4),
        gender: ['', 'male', 'female'][this.data.genderIndex]
      });
      wx.reLaunch({ url: '/pages/life/index' });
    } catch (e) {
      this.setData({ error: e.message });
    } finally {
      this.setData({ busy: false });
    }
  }
}));
