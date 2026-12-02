function vibrate(type) {
  if (typeof wx !== 'undefined' && wx.vibrateShort) wx.vibrateShort({ type, fail() {} });
}

module.exports = { tap: () => vibrate('light'), success: () => vibrate('medium') };
