const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
Page(readablePage({
  data: { busy: false, error: '' },
  async login() {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try {
      const session = await account.login();
      if (!session.families.length) wx.reLaunch({ url: '/pages/register/index' });
      else if (session.familyId && session.personId) { await account.select(session.familyId, session.personId); wx.switchTab({ url: '/pages/life/index' }); }
      else wx.reLaunch({ url: '/pages/family/index' });
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  }
}));
