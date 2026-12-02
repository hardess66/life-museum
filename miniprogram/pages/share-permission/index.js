const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
const cloud = require('../../services/cloudClient');
const { uid } = require('../../services/repository');
const { modal } = require('../../utils/page');
const haptics = require('../../utils/haptics');

Page(readablePage({
  data: { scope: 'family', token: '', busy: false, error: '', options: [
    { id: 'family', title: '家庭可见成员可查看', desc: '仅已加入家庭且拥有查看权限的成员可打开' },
    { id: 'link', title: '持有本次分享链接的亲友可查看', desc: '收到本次微信卡片的亲友可直接阅读这篇故事' }
  ] },
  onLoad(q) { this._target = { personId: q.personId, eventId: q.eventId }; wx.hideShareMenu(); },
  async onShow() {
    try {
      const context = account.personContext(this._target.personId);
      if (!account.canManageStory(context)) throw new Error('只有故事本人可以分享');
      const event = account.forContext(context).read().events.find(e => e.id === this._target.eventId && e.status === 'confirmed');
      if (!event) throw new Error('故事已撤回或不存在');
      this.setData({ title: event.title, summary: event.summary, error: '' });
      if (!this._opened) { this._opened = true; await this.prepare(); }
    } catch (e) { this.setData({ title: '', token: '', error: e.message }); }
  },
  choose(e) {
    if (this.data.revoking || this.data.scope === e.detail.value) return;
    haptics.tap();
    this.setData({ scope: e.detail.value, token: '' });
    this.prepare();
  },
  async prepare() {
    const epoch = this._epoch = (this._epoch || 0) + 1, scope = this.data.scope;
    this.setData({ busy: true, token: '', error: '' });
    try {
      const result = await cloud.call('makeShare', { ...this._target, scope, requestId: uid('share') });
      if (epoch === this._epoch) this.setData({ token: result.token, hasShares: true });
    } catch (e) { if (epoch === this._epoch) this.setData({ error: e.message }); }
    finally { if (epoch === this._epoch) this.setData({ busy: false }); }
  },
  async revoke() {
    const answer = await modal({ title: '撤回这篇故事的所有分享？', content: '已发出的链接将无法查看故事。', confirmText: '撤回' });
    if (!answer.confirm) return;
    this._epoch++;
    this.setData({ revoking: true, busy: true, token: '' });
    try {
      const { tokens } = await cloud.call('shareList', this._target);
      for (const token of tokens) await cloud.call('revokeShare', { token });
      this.setData({ hasShares: false, error: '' });
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false, revoking: false }); }
  },
  onShareAppMessage() {
    return { title: this.data.title, path: '/pages/login/index?storyShare=' + encodeURIComponent(this.data.token), imageUrl: '/assets/ui/museum-ink.png' };
  },
  onUnload() { this._epoch++; }
}));
