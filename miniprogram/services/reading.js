// Device preferences only; never stored in a person's story or cloud snapshot.
const KEY = 'lifeMuseum.reading.v1';
const { updateView } = require('../utils/view');
const SIZES = [20, 22, 24];
function read(platform = wx) {
  const value = platform.getStorageSync(KEY) || {};
  return { size: SIZES.includes(value.size) ? value.size : 20, voiceControl: value.voiceControl === 'hold' ? 'hold' : 'tap', smartFollowup: value.smartFollowup !== false };
}
function save(patch, platform = wx) {
  const next = Object.assign(read(platform), patch);
  platform.setStorageSync(KEY, next);
  return next;
}
function apply(page) {
  const preference = read(), size = preference.size;
  const changed = updateView(page, { readingSize: size, voiceControl: preference.voiceControl, smartFollowup: preference.smartFollowup,
    readingStyle: '--body-size:' + size + 'px;--small-size:' + (size - 2) + 'px;--control-size:' + (size - 4) + 'px;--caption-size:' + (size - 6) + 'px;--title-size:' + (size + 4) + 'px;--hero-size:' + (size + 6) + 'px;--display-size:' + (size + 12) + 'px;' });
  if (changed.readingStyle && page.inputLinesChanged) page.inputLinesChanged();
}
function readablePage(definition) {
  return Object.assign({}, definition, {
    data: Object.assign({ canEditMemory: true, canManageMemory: false, readingSize: 20, voiceControl: 'tap', smartFollowup: true, readingStyle: '' }, definition.data),
    onLoad(...args) { apply(this); if (definition.onLoad) return definition.onLoad.apply(this, args); },
    async onShow(...args) {
      this._navigationToken = null; apply(this);
      const account = require('./account'), session = account.snapshot();
      const memoryPage = /pages\/(life|museum|event-detail|record-detail|records|guided|revise|reminders|editor|voice|confirm|sync|profile)\//.test(this.route || '');
      if (session && session.personId && memoryPage && !this._creating) {
        try {
          let context = account.active();
          if (context.permission !== 'owner') { await account.refresh(); context = account.active(); }
          this.setData({ canEditMemory: context.permission !== 'view', canManageMemory: context.permission === 'owner' });
          if (context.permission === 'contribute' && /pages\/(revise|sync|profile)\//.test(this.route)) { wx.redirectTo({ url: '/pages/records/index' }); return; }
          if (context.permission === 'view' && /pages\/(guided|revise|reminders|editor|voice|confirm|sync|profile)\//.test(this.route)) { wx.redirectTo({ url: '/pages/records/index' }); return; }
        } catch (e) { wx.reLaunch({ url: '/pages/family/index' }); return; }
      }
      if (definition.onShow) return definition.onShow.apply(this, args);
    },
    home() { wx.reLaunch({ url: '/pages/life/index' }); },
    chooseReadingSize() {
      wx.showActionSheet({ itemList: ['大字（20）', '更大（22）', '最大（24）'], success: result => this.setReadingSize({ currentTarget: { dataset: { size: SIZES[result.tapIndex] } } }) });
    },
    setReadingSize(event) {
      save({ size: Number(event.currentTarget.dataset.size) }); apply(this);
    },
    chooseVoiceControl(event) {
      if (this.data.voiceBusy) return;
      save({ voiceControl: event.currentTarget.dataset.control }); apply(this);
    }
  });
}
module.exports = { read, save, readablePage };
