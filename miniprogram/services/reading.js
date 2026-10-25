// Device preferences only; never stored in a person's story or cloud snapshot.
const KEY = 'lifeMuseum.reading.v1';
const { updateView } = require('../utils/view');
const SIZES = [20, 22, 24];
function read(platform = wx) {
  try {
    const value = platform.getStorageSync(KEY) || {};
    return { size: SIZES.includes(value.size) ? value.size : 20, voiceControl: value.voiceControl === 'hold' ? 'hold' : 'tap', smartFollowup: value.smartFollowup !== false };
  } catch (e) { return { size: 20, voiceControl: 'tap', smartFollowup: true }; }
}
function save(patch, platform = wx) {
  const next = Object.assign(read(platform), patch);
  if (!SIZES.includes(next.size) || !['tap', 'hold'].includes(next.voiceControl) || typeof next.smartFollowup !== 'boolean') throw new Error('请选择支持的字号或录音方式');
  platform.setStorageSync(KEY, next);
  return next;
}
function apply(page) {
  const preference = read(), size = preference.size;
  const changed = updateView(page, { readingSize: size, voiceControl: preference.voiceControl, smartFollowup: preference.smartFollowup,
    readingStyle: '--body-size:' + size + 'px;--small-size:' + (size - 2) + 'px;--title-size:' + (size + 4) + 'px;--hero-size:' + (size + 6) + 'px;--display-size:' + (size + 12) + 'px;' });
  const tab = page.getTabBar && page.getTabBar(); if (tab && tab.refresh) tab.refresh();
  if (changed.readingStyle && page.inputLinesChanged) page.inputLinesChanged();
}
function readablePage(definition) {
  const result = Object.assign({}, definition, {
    data: Object.assign({ readingSize: 20, voiceControl: 'tap', smartFollowup: true, readingStyle: '' }, definition.data),
    onLoad(...args) { apply(this); if (definition.onLoad) return definition.onLoad.apply(this, args); },
    onShow(...args) { this._navigationToken = null; apply(this); if (definition.onShow) return definition.onShow.apply(this, args); },
    chooseReadingSize() {
      wx.showActionSheet({ itemList: ['大字（20）', '更大（22）', '最大（24）'], success: result => this.setReadingSize({ currentTarget: { dataset: { size: SIZES[result.tapIndex] } } }) });
    },
    setReadingSize(event) {
      try { save({ size: Number(event.currentTarget.dataset.size) }); apply(this); }
      catch (e) { wx.showToast({ title: '字号未保存，请重试', icon: 'none' }); }
    },
    chooseVoiceControl(event) {
      if (this.data.voiceBusy) return;
      try { save({ voiceControl: event.currentTarget.dataset.control }); apply(this); }
      catch (e) { wx.showToast({ title: '录音方式未保存，请重试', icon: 'none' }); }
    }
  });
  return result;
}
module.exports = { read, save, readablePage, SIZES };
