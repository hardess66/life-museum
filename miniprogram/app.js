const account = require('./services/account');
App({
  globalData: { storageError: null },
  onLaunch() { try { account.initialize(); } catch (e) { this.globalData.storageError = e.message; } },
  onShow() { if (account.snapshot()) account.syncAll().catch(() => {}); }
});
