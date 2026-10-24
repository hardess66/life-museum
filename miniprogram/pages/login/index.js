const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
Page(readablePage({
  data: { busy: false, error: '' },
  onLoad(query) { this._manual = query && query.manual === '1'; },
  onShow() { if (!this._manual && !this._started) { this._started = true; return this.login(); } },
  async login() {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try {
      const session = await account.login();
      if (!session.families.length) wx.reLaunch({ url: '/pages/register/index' });
      else if (session.familyId && session.personId) { await account.select(session.familyId, session.personId); wx.switchTab({ url: '/pages/life/index' }); }
      else if (session.families.length === 1 && session.families[0].people.length === 1) { await account.select(session.families[0].id, session.families[0].people[0].id); wx.switchTab({ url: '/pages/life/index' }); }
      else wx.reLaunch({ url: '/pages/family/index' });
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  }
}));
