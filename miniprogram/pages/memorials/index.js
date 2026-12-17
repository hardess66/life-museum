const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
const cloud = require('../../services/cloudClient');
const { uid } = require('../../services/repository');
const { modal } = require('../../utils/page');
const haptics = require('../../utils/haptics');

Page(readablePage({
  data: {
    personName: '',
    defaultAuthorName: '',
    canManage: false,
    canWrite: false,
    memorials: [],
    pending: [],
    invites: [],
    reading: null,
    showEditor: false,
    createMode: '',
    showAuthorFields: false,
    showGuestBox: false,
    title: '',
    authorName: '',
    authorRelation: '',
    content: '',
    sourceType: 'original',
    sourceUrl: '',
    snapshotUrl: '',
    inviteNote: '',
    guestInvite: null,
    loading: true,
    busy: false,
    error: ''
  },
  onLoad(q) {
    this._personId = (q && q.personId) || '';
    if (q && q.create === '1') this._openCreate = true;
  },
  onShow() {
    this.reload();
  },
  async reload() {
    const session = account.snapshot();
    if (!session) { wx.reLaunch({ url: '/pages/login/index' }); return; }
    this._personId = this._personId || account.active().personId;
    const ctx = account.personContext(this._personId);
    const defaultAuthorName = (session.user && session.user.nickname) || '';
    this.setData({ personName: ctx.person.name, defaultAuthorName, loading: true, error: '' });
    try {
      const res = await cloud.call('listMemorials', { personId: this._personId });
      const fmt = ts => new Date(ts + 8 * 3600000).toISOString().slice(0, 10);
      this.setData({
        canManage: !!res.canManage,
        canWrite: !!res.canWrite,
        memorials: (res.memorials || []).map(m => ({ ...m, date: fmt(m.createdAt) })),
        pending: (res.pending || []).map(m => ({ ...m, date: fmt(m.createdAt) })),
        invites: (res.invites || []).map(i => ({ ...i, expires: fmt(i.expiresAt) })),
        showEditor: this._openCreate ? true : this.data.showEditor,
        loading: false
      });
      this._openCreate = false;
    } catch (e) {
      this.setData({ loading: false, error: e.message });
    }
  },
  input(e) {
    this.setData({ [e.currentTarget.dataset.field]: e.detail.value });
  },
  toggleEditor() {
    haptics.tap();
    this.setData({
      showEditor: !this.data.showEditor,
      createMode: '',
      showAuthorFields: false,
      reading: null,
      error: ''
    });
  },
  pickCreateMode(e) {
    const mode = e.currentTarget.dataset.mode;
    haptics.tap();
    this.setData({ createMode: mode, error: '' });
    if (mode === 'ocr') {
      this.ocrManuscript();
    }
  },
  resetCreateMode() {
    this.setData({ createMode: '', error: '' });
  },
  toggleAuthorFields() {
    this.setData({ showAuthorFields: !this.data.showAuthorFields });
  },
  toggleGuestBox() {
    this.setData({ showGuestBox: !this.data.showGuestBox });
  },
  openReading(e) {
    const id = e.currentTarget.dataset.id;
    const item = this.data.memorials.find(m => m.id === id) || this.data.pending.find(m => m.id === id);
    if (item) this.setData({ reading: item, showEditor: false });
  },
  closeReading() {
    this.setData({ reading: null });
  },
  copySourceUrl() {
    const url = this.data.reading && this.data.reading.sourceUrl;
    if (!url) return;
    wx.setClipboardData({ data: url });
  },
  async fetchSnapshot() {
    if (this.data.busy) return;
    const url = String(this.data.snapshotUrl || '').trim();
    if (!url) { this.setData({ error: '请粘贴微信公众号推文或百科词条链接' }); return; }
    this.setData({ busy: true, error: '' });
    try {
      const res = await cloud.call('fetchArticleSnapshot', { personId: this._personId, url });
      this.setData({
        title: res.title || this.data.title,
        authorName: res.authorName || this.data.authorName,
        content: res.content || this.data.content,
        sourceType: res.sourceType || 'wechat',
        sourceUrl: res.sourceUrl || url
      });
      wx.showToast({ title: '已读取文章', icon: 'success' });
    } catch (e) {
      this.setData({ error: e.message });
    } finally {
      this.setData({ busy: false });
    }
  },
  async ocrManuscript() {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try {
      const picked = await new Promise((resolve, reject) =>
        wx.chooseMedia({ count: 1, mediaType: ['image'], sourceType: ['camera', 'album'], sizeType: ['compressed'], success: resolve, fail: reject })
      );
      const file = picked.tempFiles && picked.tempFiles[0];
      if (!file) return;
      const asset = await cloud.call('reserveAsset', { personId: this._personId, uploadId: uid('ocr'), kind: 'photo' });
      const ticket = await cloud.call('assetUploadTicket', { assetId: asset.id });
      const uploaded = await require('../../services/cloudUpload').upload(ticket, file.tempFilePath);
      const ready = await cloud.call('finalizeAsset', { assetId: asset.id, fileID: uploaded.fileID });
      const res = await cloud.call('ocrMemorialPhoto', { personId: this._personId, assetId: ready.id });
      const merged = [this.data.content.trim(), (res.text || '').trim()].filter(Boolean).join('\n\n');
      this.setData({ content: merged, sourceType: 'ocr' });
      wx.showToast({ title: '已识别手稿文字', icon: 'success' });
    } catch (e) {
      if (!/cancel/i.test(e.errMsg || '')) this.setData({ error: e.message });
      else if (!this.data.content) this.setData({ createMode: '' });
    } finally {
      this.setData({ busy: false });
    }
  },
  async saveMemorial() {
    if (this.data.busy) return;
    const content = String(this.data.content || '').trim();
    if (!content) { this.setData({ error: '请先填写或识别正文内容' }); return; }
    const firstLine = content.split('\n')[0].trim().slice(0, 20);
    const title = String(this.data.title || '').trim() || firstLine || ('怀念' + this.data.personName);
    const authorName = String(this.data.authorName || '').trim() || this.data.defaultAuthorName || '家人';
    this.setData({ busy: true, error: '' });
    try {
      await cloud.call('saveMemorial', {
        personId: this._personId,
        requestId: uid('mem'),
        title,
        authorName,
        authorRelation: this.data.authorRelation,
        content,
        sourceType: this.data.sourceType,
        sourceUrl: this.data.sourceUrl
      });
      this.setData({
        showEditor: false,
        createMode: '',
        showAuthorFields: false,
        title: '',
        authorName: '',
        authorRelation: '',
        content: '',
        sourceType: 'original',
        sourceUrl: '',
        snapshotUrl: ''
      });
      await this.reload();
      wx.showToast({ title: this.data.canManage ? '已收入文集' : '已提交管理人审核', icon: 'success' });
    } catch (e) {
      this.setData({ error: e.message });
    } finally {
      this.setData({ busy: false });
    }
  },
  async deleteMemorial(e) {
    const id = e.currentTarget.dataset.id;
    const ok = await modal({ title: '删除这篇纪念文章？', confirmColor: '#b04a44' });
    if (!ok.confirm) return;
    try {
      await cloud.call('deleteMemorial', { personId: this._personId, memorialId: id });
      this.setData({ reading: null });
      await this.reload();
    } catch (err) {
      this.setData({ error: err.message });
    }
  },
  async createGuestLink() {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try {
      const invite = await cloud.call('createMemorialInvite', { personId: this._personId, note: this.data.inviteNote });
      this.setData({ guestInvite: invite, inviteNote: '' });
      await this.reload();
    } catch (e) {
      this.setData({ error: e.message });
    } finally {
      this.setData({ busy: false });
    }
  },
  async reviewSubmission(e) {
    const { id, approve } = e.currentTarget.dataset;
    const ok = await modal({ title: approve ? '审核通过并收入文集？' : '退回这篇投稿？' });
    if (!ok.confirm) return;
    this.setData({ busy: true, error: '' });
    try {
      await cloud.call('reviewGuestMemorial', { personId: this._personId, memorialId: id, approve: !!approve });
      this.setData({ reading: null });
      await this.reload();
    } catch (err) {
      this.setData({ error: err.message });
    } finally {
      this.setData({ busy: false });
    }
  },
  onShareAppMessage() {
    const inv = this.data.guestInvite;
    if (inv) return { title: '邀请你为' + this.data.personName + '写一篇纪念文章', path: inv.path };
    return { title: '人生博物馆', path: '/pages/login/index' };
  }
}));
