const { openPage } = require('../../utils/navigation');
const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
Page(readablePage({ onShow() { if (!account.snapshot()) wx.reLaunch({ url: '/pages/login/index' }); }, family() { openPage(this, { url: '/pages/family/index' }); } }));
