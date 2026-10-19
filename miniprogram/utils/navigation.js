function openPage(page, options) {
  if (page._navigationToken) return false;
  const token = {}; page._navigationToken = token;
  const fail = () => { if (page._navigationToken !== token) return; page._navigationToken = null; wx.showToast({ title: '页面未打开，请再试一次', icon: 'none' }); };
  try { wx[options.replace ? 'redirectTo' : 'navigateTo']({ url: options.url, fail }); }
  catch (e) { fail(); }
  return true;
}
module.exports = { openPage };
