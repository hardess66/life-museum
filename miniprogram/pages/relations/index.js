const account = require('../../services/account');
Page({ onShow() { if (!account.snapshot()) wx.reLaunch({ url: '/pages/login/index' }); }, family() { wx.navigateTo({ url: '/pages/family/index' }); } });
