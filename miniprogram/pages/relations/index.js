const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
Page(readablePage({ onShow() { if (!account.snapshot()) wx.reLaunch({ url: '/pages/login/index' }); }, family() { wx.navigateTo({ url: '/pages/family/index' }); } }));
