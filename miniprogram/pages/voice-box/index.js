const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
const cloud = require('../../services/cloudClient');
const { uid } = require('../../services/repository');
const { getRecorderService } = require('../../services/audio');
const { modal } = require('../../utils/page');
const haptics = require('../../utils/haptics');

const CATEGORIES = ['乡音寄语', '婴儿奶音', '家庭祝福', '日常声音'];

function defaultVoiceTitle(category) {
  const d = new Date(Date.now() + 8 * 3600000);
  return (d.getUTCMonth() + 1) + '月' + d.getUTCDate() + '日 ' + category;
}

Page(readablePage({
  data: {
    personName: '',
    canRecord: false,
    categories: CATEGORIES,
    categoryIndex: 0,
    showMoreFields: false,
    title: '',
    note: '',
    recording: false,
    seconds: 0,
    tempAudioPath: '',
    tempDuration: 0,
    capsules: [],
    playingId: '',
    loading: true,
    busy: false,
    error: ''
  },
  onLoad(q) {
    this._personId = (q && q.personId) || '';
    this._recordKey = uid('vbox');
  },
  onShow() {
    this._live = true;
    const session = account.snapshot();
    if (!session) { wx.reLaunch({ url: '/pages/login/index' }); return; }
    this._personId = this._personId || account.active().personId;
    const ctx = account.personContext(this._personId);
    this.setData({ personName: ctx.person.name, canRecord: ctx.permission !== 'view' });
    this._unsubscribe = getRecorderService().subscribe(this._recordKey, (s) => {
      if (!this._live) return;
      this.setData({
        recording: !!s.recording,
        seconds: s.seconds || 0,
        ...(s.tempFilePath ? { tempAudioPath: s.tempFilePath, tempDuration: s.duration || 0 } : {}),
        ...(s.audioError ? { error: s.audioError } : {})
      });
    });
    this.reload();
  },
  onHide() {
    this._live = false;
    if (this.data.recording) getRecorderService().stop(this._recordKey, true);
    if (this._unsubscribe) { this._unsubscribe(); this._unsubscribe = null; }
    if (this._player) { this._player.destroy(); this._player = null; }
    this.setData({ playingId: '' });
  },
  onUnload() {
    this.onHide();
    getRecorderService().forget(this._recordKey);
  },
  async reload() {
    this.setData({ loading: true, error: '' });
    try {
      const res = await cloud.call('listVoiceCapsules', { personId: this._personId });
      const fmt = ts => new Date(ts + 8 * 3600000).toISOString().slice(0, 10);
      this.setData({
        capsules: (res.capsules || []).map(c => ({
          ...c,
          date: fmt(c.createdAt),
          secLabel: Math.max(1, Math.round((c.duration || 0) / 1000)) + ' 秒'
        })),
        loading: false
      });
    } catch (e) {
      this.setData({ loading: false, error: e.message });
    }
  },
  input(e) {
    this.setData({ [e.currentTarget.dataset.field]: e.detail.value });
  },
  chooseCategoryChip(e) {
    haptics.tap();
    this.setData({ categoryIndex: Number(e.currentTarget.dataset.index) });
  },
  toggleMoreFields() {
    this.setData({ showMoreFields: !this.data.showMoreFields });
  },
  rerecord() {
    haptics.tap();
    this.setData({ tempAudioPath: '', tempDuration: 0, seconds: 0, error: '' });
  },
  toggleRecord() {
    if (this.data.busy) return;
    haptics.tap();
    const rec = getRecorderService();
    if (this.data.recording) {
      rec.stop(this._recordKey, false);
      return;
    }
    this.setData({ error: '', tempAudioPath: '', tempDuration: 0 });
    try {
      rec.start(this._recordKey, { transient: true });
    } catch (e) {
      this.setData({ error: e.message });
    }
  },
  async saveCapsule() {
    if (this.data.busy || !this.data.tempAudioPath) return;
    const category = CATEGORIES[this.data.categoryIndex] || CATEGORIES[0];
    const title = String(this.data.title || '').trim() || defaultVoiceTitle(category);
    this.setData({ busy: true, error: '' });
    try {
      const asset = await cloud.call('reserveAsset', {
        personId: this._personId,
        uploadId: uid('vaudio'),
        kind: 'audio'
      });
      const ticket = await cloud.call('assetUploadTicket', { assetId: asset.id });
      const uploaded = await require('../../services/cloudUpload').upload(ticket, this.data.tempAudioPath);
      const ready = await cloud.call('finalizeAsset', { assetId: asset.id, fileID: uploaded.fileID });
      await cloud.call('saveVoiceCapsule', {
        personId: this._personId,
        requestId: uid('cap'),
        assetId: ready.id,
        title,
        category,
        note: this.data.note,
        duration: this.data.tempDuration
      });
      this.setData({ title: '', note: '', showMoreFields: false, tempAudioPath: '', tempDuration: 0, seconds: 0 });
      await this.reload();
      wx.showToast({ title: '已存入留声匣', icon: 'success' });
    } catch (e) {
      this.setData({ error: e.message });
    } finally {
      this.setData({ busy: false });
    }
  },
  async playCapsule(e) {
    const id = e.currentTarget.dataset.id;
    if (this.data.playingId === id) {
      if (this._player) this._player.stop();
      this.setData({ playingId: '' });
      return;
    }
    this.setData({ playingId: id, error: '' });
    try {
      const { url } = await cloud.call('voiceCapsuleAudio', { personId: this._personId, capsuleId: id });
      if (!this._live) return;
      if (this._player) this._player.destroy();
      this._player = wx.createInnerAudioContext();
      this._player.onEnded(() => { if (this._live) this.setData({ playingId: '' }); });
      this._player.onError(() => { if (this._live) this.setData({ playingId: '', error: '声音播放失败，请重试' }); });
      this._player.src = url;
      this._player.play();
    } catch (err) {
      if (this._live) this.setData({ playingId: '', error: err.message });
    }
  },
  async removeCapsule(e) {
    const id = e.currentTarget.dataset.id;
    const ok = await modal({ title: '删除这段留声？', confirmColor: '#b04a44' });
    if (!ok.confirm) return;
    try {
      await cloud.call('deleteVoiceCapsule', { personId: this._personId, capsuleId: id });
      await this.reload();
    } catch (err) {
      this.setData({ error: err.message });
    }
  }
}));
