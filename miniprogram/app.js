const account = require('./services/account');
App({
  globalData: { storageError: null },
  onLaunch() { try { account.initialize(); } catch (e) { this.globalData.storageError = e.message; } },
  // Old experience QR codes may still point at a page removed from the current package.
  onPageNotFound() { wx.reLaunch({ url: '/pages/login/index' }); },
  onShow() { if (account.snapshot()) account.syncAll().catch(() => {}); }
});
