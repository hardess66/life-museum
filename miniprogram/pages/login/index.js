const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
const { phoneAuthorizationError } = require('../../services/phoneAuthorization');
Page(readablePage({
  data: { navTop: 64, busy: false, error: '', returning: false, privacyReady: false, privacyChecking: false, privacyNeeded: false, showPrivacy: false, privacyName: '小程序隐私保护指引' },
  onLoad(query) {
    this._comments = query && query.comments; this._storyShare = query && query.storyShare; this._join = query && query.join; this._manual = query && query.manual === '1'; this._reminder = query && query.reminder; this._invite = query && query.invite; this._memorialSubmit = query && query.memorialSubmit;
    try {
      const info = wx.getWindowInfo();
      const capsule = wx.getMenuButtonBoundingClientRect();
      this.setData({ navTop: (capsule && capsule.bottom ? capsule.bottom + 12 : (info && info.statusBarHeight ? info.statusBarHeight + 48 : 64)) });
    } catch (ignored) {}
    const cached = wx.getStorageSync('life.session.v2');
    this.setData({ returning: !!(cached && cached.user && cached.user.phoneVerified) });
    if (!this.data.returning) this.checkPrivacy();
  },
  onShow() { if (!this._manual && this.data.returning && !this._started) { this._started = true; this.login(); } },
  async checkPrivacy() {
    if (this.data.privacyChecking) return false;
    this.setData({ privacyChecking: true, error: '' });
    try {
      const setting = await new Promise((resolve, reject) => wx.getPrivacySetting({ success: resolve, fail: reject }));
      this.setData({ privacyReady: true, privacyNeeded: !!setting.needAuthorization, privacyName: setting.privacyContractName || '小程序隐私保护指引' });
      return true;
    } catch (e) { this.setData({ privacyReady: false, error: e.message || '暂时无法读取隐私授权状态，请重新点击登录' }); return false; }
    finally { this.setData({ privacyChecking: false }); }
  },
  async preparePhone() {
    if (!await this.checkPrivacy()) return;
    if (this.data.privacyNeeded) this.setData({ showPrivacy: true });
  },
  agreePrivacy(event) {
    const detail = event.detail || {};
    if (/fail|deny|cancel/i.test(detail.errMsg || '')) { this.setData({ error: '隐私同意未完成，请重试' }); return; }
    this.setData({ showPrivacy: false, error: '' });
    this.checkPrivacy();
  },
  closePrivacy() { this.setData({ showPrivacy: false }); },
  blockTouch() {},
  phoneLogin(event) {
    const detail = event.detail || {}, code = detail.code;
    if (!code) {
      // Keep the provider failure visible to developers without logging credentials or encrypted phone data.
      console.warn('[phone authorization]', { errno: detail.errno, errMsg: detail.errMsg });
      this.setData({ error: phoneAuthorizationError(detail) });
      if (/privacy permission is not authorized/i.test(detail.errMsg || '')) this.setData({ privacyNeeded: true, showPrivacy: true });
      return;
    }
    return this.login(code);
  },
  async login(phoneCode) {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try {
      const session = await account.login(typeof phoneCode === 'string' ? phoneCode : undefined);
      if (this._comments) { wx.redirectTo({ url: '/pages/notifications/index' }); return; }
      if (this._storyShare) {
        try {
          const target = await require('../../services/cloudClient').call('resolveShare', { token: this._storyShare });
          if (target.shared) { wx.redirectTo({ url: '/pages/event-detail/index?token=' + encodeURIComponent(this._storyShare) }); return; }
          await account.select(target.familyId, target.personId);
          wx.redirectTo({ url: '/pages/event-detail/index?id=' + target.eventId });
        } catch (e) { this.setData({ error: e.message, showJoin: ['FORBIDDEN','NOT_FOUND'].includes(e.code) }); }
        return;
      }
      if (this._join) { wx.redirectTo({ url: '/pages/family-join/index?code=' + encodeURIComponent(this._join === 'start' ? '' : this._join) }); return; }
      if (this._invite) { wx.redirectTo({ url: '/pages/invite/index?token=' + encodeURIComponent(this._invite) }); return; }
      if (this._memorialSubmit) { wx.redirectTo({ url: '/pages/memorial-submit/index?token=' + encodeURIComponent(this._memorialSubmit) }); return; }
      if (this._reminder) {
        const target = await require('../../services/cloudClient').call('reminderResolve', { reminderId: this._reminder });
        await account.select(target.familyId, target.personId); this._reminder = null;
        wx.redirectTo({ url: '/pages/event-detail/index?id=' + target.eventId }); return;
      }
      if (!session.families.length) wx.reLaunch({ url: '/pages/register/index' });
      else if (session.familyId && session.personId) { await account.select(session.familyId, session.personId); wx.reLaunch({ url: '/pages/life/index' }); }
      else if (session.families.length === 1 && session.families[0].people.length === 1 && session.families[0].people[0].permission !== 'none') { await account.select(session.families[0].id, session.families[0].people[0].id); wx.reLaunch({ url: '/pages/life/index' }); }
      else wx.reLaunch({ url: '/pages/family/index' });
    } catch (e) {
      this._reminder = null;
      if (e.code === 'PHONE_REQUIRED') { this.setData({ returning: false }); await this.checkPrivacy(); }
      this.setData({ error: e.message });
    }
    finally { this.setData({ busy: false }); }
  },
  joinFamily() { wx.navigateTo({ url: "/pages/family-join/index" }); },
  privacy() { wx.openPrivacyContract({ fail: () => this.setData({ error: '隐私保护指引暂不可用，请稍后重试' }) }); }
}));
