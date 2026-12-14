const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
const cloud = require('../../services/cloudClient');

Page(readablePage({
  data: {
    personName: '',
    note: '',
    title: '',
    authorName: '',
    authorRelation: '',
    content: '',
    submitted: false,
    loading: true,
    busy: false,
    error: ''
  },
  onLoad(q) {
    this._token = (q && q.token) || '';
  },
  async onShow() {
    if (!account.snapshot()) {
      wx.reLaunch({ url: '/pages/login/index' });
      return;
    }
    if (!this._token) {
      this.setData({ loading: false, error: '征集链接无效' });
      return;
    }
    this.setData({ loading: true, error: '' });
    try {
      const res = await cloud.call('previewMemorialInvite', { token: this._token });
      this.setData({ personName: res.personName, note: res.note || '', loading: false });
    } catch (e) {
      this.setData({ loading: false, error: e.message });
    }
  },
  input(e) {
    this.setData({ [e.currentTarget.dataset.field]: e.detail.value });
  },
  async submit() {
    if (this.data.busy || this.data.submitted) return;
    this.setData({ busy: true, error: '' });
    try {
      await cloud.call('submitGuestMemorial', {
        token: this._token,
        title: this.data.title,
        authorName: this.data.authorName,
        authorRelation: this.data.authorRelation,
        content: this.data.content
      });
      this.setData({ submitted: true });
    } catch (e) {
      this.setData({ error: e.message });
    } finally {
      this.setData({ busy: false });
    }
  }
}));
