const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
const cloud = require('../../services/cloudClient');
const { buildPhotoAxis } = require('../../services/photoTimeline');
const { uid } = require('../../services/repository');

Page(readablePage({
  data: {
    personName: '',
    canEdit: false,
    mode: 'playback', // 'playback' | 'compare'
    items: [],
    stages: [],
    currentIndex: 0,
    prevIndex: 0,
    playing: false,
    compareLeft: 0,
    compareRight: 1,
    compareSlot: 'compareLeft',
    splitPercent: 50,
    aligning: false,
    showSliders: false,
    quickStages: [
      { label: '幼年', midAge: 8 },
      { label: '青年', midAge: 24 },
      { label: '中年', midAge: 46 },
      { label: '晚年', midAge: 68 }
    ],
    selectedQuickStage: '',
    editEyeX: 50,
    editEyeY: 36,
    editScale: 100,
    editYear: '',
    loading: true,
    busy: false,
    error: ''
  },
  onLoad(q) {
    this._personId = (q && q.personId) || '';
  },
  onShow() {
    this._live = true;
    this.reload();
  },
  onHide() {
    this._live = false;
    this.stopPlayback();
  },
  onUnload() {
    this._live = false;
    this.stopPlayback();
  },
  async reload() {
    const session = account.snapshot();
    if (!session) { wx.reLaunch({ url: '/pages/login/index' }); return; }
    this._personId = this._personId || account.active().personId;
    const ctx = account.personContext(this._personId);
    const repo = account.forContext(ctx);
    this.setData({ personName: ctx.person.name, canEdit: ctx.permission !== 'view', loading: true, error: '' });
    try {
      await repo.sync().catch(() => {});
      const state = repo.read();
      this._birthYear = (state.person && state.person.birthYear) || null;
      const metaRes = await cloud.call('getPortraitMeta', { personId: this._personId }).catch(() => ({ meta: {} }));
      const axis = buildPhotoAxis(state, metaRes.meta || {});
      const enriched = await Promise.all(
        axis.items.map(async item => {
          let url = '';
          try { url = (await cloud.call('assetURL', { assetId: item.assetId })).url; } catch (ignored) {}
          return { ...item, url, posStyle: this.focusStyle(item.focus) };
        })
      );
      if (!this._live) return;
      const rightIdx = enriched.length > 1 ? enriched.length - 1 : 0;
      this.setData({
        items: enriched,
        stages: axis.stages,
        currentIndex: 0,
        prevIndex: 0,
        compareLeft: 0,
        compareRight: rightIdx,
        loading: false
      });
      this.syncAlignFields(0);
    } catch (e) {
      if (this._live) this.setData({ loading: false, error: e.message });
    }
  },
  focusStyle(focus) {
    const f = focus || { eyeX: 0.5, eyeY: 0.36, scale: 1 };
    const tx = (0.5 - f.eyeX) * 100;
    const ty = (0.38 - f.eyeY) * 100;
    return `transform: translate(${tx.toFixed(1)}%, ${ty.toFixed(1)}%) scale(${f.scale.toFixed(2)});`;
  },
  switchMode(e) {
    this.stopPlayback();
    this.setData({ mode: e.currentTarget.dataset.mode });
  },
  selectPhoto(e) {
    const idx = Number(e.currentTarget.dataset.index);
    if (idx === this.data.currentIndex) return;
    this.setData({ prevIndex: this.data.currentIndex, currentIndex: idx });
    this.syncAlignFields(idx);
  },
  togglePlayback() {
    if (this.data.items.length < 2) return;
    if (this.data.playing) { this.stopPlayback(); return; }
    this.setData({ playing: true });
    this._timer = setInterval(() => {
      if (!this._live) return;
      const cur = this.data.currentIndex;
      const next = (cur + 1) % this.data.items.length;
      this.setData({ prevIndex: cur, currentIndex: next });
      this.syncAlignFields(next);
    }, 2400);
  },
  stopPlayback() {
    clearInterval(this._timer);
    this._timer = null;
    if (this.data.playing) this.setData({ playing: false });
  },
  onSplitChange(e) {
    this.setData({ splitPercent: Number(e.detail.value) });
  },
  pickCompare(e) {
    this.setData({ [e.currentTarget.dataset.side]: Number(e.detail.value) });
  },
  setCompareSlot(e) {
    this.setData({ compareSlot: e.currentTarget.dataset.slot });
  },
  pickCompareThumb(e) {
    const idx = Number(e.currentTarget.dataset.index);
    this.setData({ [this.data.compareSlot]: idx });
  },
  syncAlignFields(index) {
    const item = this.data.items[index];
    if (!item) return;
    this.setData({
      editEyeX: Math.round(item.focus.eyeX * 100),
      editEyeY: Math.round(item.focus.eyeY * 100),
      editScale: Math.round(item.focus.scale * 100),
      editYear: item.year ? String(item.year) : '',
      selectedQuickStage: item.stage || ''
    });
  },
  toggleAlign() {
    this.stopPlayback();
    this.setData({ aligning: !this.data.aligning, showSliders: false });
  },
  toggleSliders() {
    this.setData({ showSliders: !this.data.showSliders });
  },
  pickQuickStage(e) {
    const { label, age } = e.currentTarget.dataset;
    const nowYear = new Date().getFullYear();
    const baseYear = this._birthYear || nowYear - 60;
    const estYear = Math.min(nowYear, Math.max(1900, baseYear + Number(age || 25)));
    this.setData({ selectedQuickStage: label, editYear: String(estYear) });
  },
  changeAlign(e) {
    const field = e.currentTarget.dataset.field;
    const val = Number(e.detail.value);
    this.setData({ [field]: val });
    const idx = this.data.currentIndex;
    const focus = {
      eyeX: (field === 'editEyeX' ? val : this.data.editEyeX) / 100,
      eyeY: (field === 'editEyeY' ? val : this.data.editEyeY) / 100,
      scale: (field === 'editScale' ? val : this.data.editScale) / 100
    };
    this.setData({
      ['items[' + idx + '].focus']: focus,
      ['items[' + idx + '].posStyle']: this.focusStyle(focus)
    });
  },
  inputYear(e) {
    this.setData({ editYear: e.detail.value });
  },
  async saveAlignment() {
    const item = this.data.items[this.data.currentIndex];
    if (!item || this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try {
      await cloud.call('savePortraitMeta', {
        personId: this._personId,
        assetId: item.assetId,
        eyeX: this.data.editEyeX / 100,
        eyeY: this.data.editEyeY / 100,
        scale: this.data.editScale / 100,
        year: this.data.editYear ? Number(this.data.editYear) : null,
        caption: item.title,
        standalone: !item.eventId
      });
      this.setData({ aligning: false });
      await this.reload();
      wx.showToast({ title: '已保存对齐', icon: 'success' });
    } catch (e) {
      this.setData({ error: e.message });
    } finally {
      this.setData({ busy: false });
    }
  },
  async addStandalonePhoto() {
    if (this.data.busy || !this.data.canEdit) return;
    this.setData({ busy: true, error: '' });
    try {
      const picked = await new Promise((resolve, reject) =>
        wx.chooseMedia({ count: 1, mediaType: ['image'], sourceType: ['album', 'camera'], sizeType: ['compressed'], success: resolve, fail: reject })
      );
      const file = picked.tempFiles && picked.tempFiles[0];
      if (!file) return;
      const asset = await cloud.call('reserveAsset', { personId: this._personId, uploadId: uid('face'), kind: 'photo' });
      const ticket = await cloud.call('assetUploadTicket', { assetId: asset.id });
      const uploaded = await require('../../services/cloudUpload').upload(ticket, file.tempFilePath);
      const ready = await cloud.call('finalizeAsset', { assetId: asset.id, fileID: uploaded.fileID });
      await cloud.call('savePortraitMeta', {
        personId: this._personId,
        assetId: ready.id,
        eyeX: 0.5,
        eyeY: 0.36,
        scale: 1,
        standalone: true,
        caption: '岁月留影'
      });
      await this.reload();
      wx.showToast({ title: '已加入岁月轴', icon: 'success' });
    } catch (e) {
      if (!/cancel/i.test(e.errMsg || '')) this.setData({ error: e.message });
    } finally {
      this.setData({ busy: false });
    }
  }
}));
