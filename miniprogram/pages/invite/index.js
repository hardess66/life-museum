const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
const cloud = require('../../services/cloudClient');
Page(readablePage({
  data: { busy: false, loading: true, error: '', invitation: null, name: '' },
  onLoad(q) { this._token = q.token || ''; this.load(); },
  async load() {
    this.setData({ loading: true, error: '' });
    try { if (!account.snapshot()) await account.login(); const invitation = await cloud.call('previewInvite', { token: this._token }); if (invitation.claimed && invitation.requestStatus === 'approved') {
      const result = await account.acceptInvite(this._token, '');
      if (result.personId && account.snapshot().personId === result.personId) { wx.reLaunch({ url: '/pages/life/index' }); return; }
    }
    this.setData({ ownedFamilies:account.snapshot().families.filter(f=>f.role==='owner' && f.id!==invitation.familyId), invitation, name: invitation.claimPersonId ? invitation.targetName : account.snapshot().user.nickname || '' }); }
    catch (e) { if (e.code === 'PHONE_REQUIRED') { wx.redirectTo({ url: '/pages/login/index?invite=' + encodeURIComponent(this._token) }); return; } this.setData({ error: e.message }); }
    finally { this.setData({ loading: false }); }
  },
  merge(e) { wx.navigateTo({url:'/pages/family-manage/index?familyId='+e.currentTarget.dataset.id+'&invite='+encodeURIComponent(this._token)}); },
  name(e) { this.setData({ name: e.detail.value }); },
  async join() {
    if (this.data.busy) return; this.setData({ busy: true, error: '' });
    try { const result = await account.acceptInvite(this._token, this.data.name.trim()); if (result.pending) { await this.load(); } else { wx.reLaunch({ url: account.snapshot().personId ? '/pages/life/index' : '/pages/family/index' }); } }
    catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  }
}));
