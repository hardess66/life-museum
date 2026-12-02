const { readablePage } = require('../../services/reading');
const { guard } = require('../../utils/page');
const { openPage } = require('../../utils/navigation');
const account = require('../../services/account');
const cloud = require('../../services/cloudClient');
const reminders = require('../../services/reminders');
const { uid } = require('../../services/repository');
Page(readablePage({
  data: { reminders: [], busy: false, loaded: false, error: '', event: null, templateId: null },
  onLoad(q) { this._eventId = q.event || ''; this.setData(reminders.dateParts(Date.now() + 86400000)); },
  async onShow() {
    this._active = true; this.setData({ loaded: false, error: '' });
    try {
      const state = guard(); if (!state) return; this._repo = account.getRepository(); this._personId = state.person.id;
      if (account.active().permission === 'view') throw new Error('没有继续讲述的权限');
      await this._repo.sync(); if (!this._active) return;
      const result = await reminders.list(); if (!this._active) return;
      const event = this._repo.read().events.find(e => e.id === this._eventId && e.status === 'confirmed');
      if (this._eventId && !event) throw new Error('故事已撤回或不存在');
      this.setData({ ...result, event: event ? { id: event.id, title: event.title, question: event.nextQuestion || '' } : null, loaded: true });
    } catch (e) { if (this._active) this.setData({ error: e.message }); }
  },
  change(e) { this._requestId = null; this._accepted = false; this.setData({ [e.currentTarget.dataset.field]: e.detail.value }); },
  inApp() { return this.schedule('in_app'); },
  wechat() {
    if (this.data.busy || !this.data.templateId) return;
    const dueAt = Date.parse(this.data.date + 'T' + this.data.time + ':00+08:00');
    if (!this.data.loaded || !this.data.event || !Number.isFinite(dueAt) || dueAt < Date.now() + 60000) { this.setData({ error: '请选择一分钟以后的时间' }); return; }
    // Must run directly within the user's tap; do not await sync before this call.
    this.setData({ busy: true, error: '' });
    wx.requestSubscribeMessage({ tmplIds: [this.data.templateId], success: result => {
      if (!this._active) return;
      this.setData({ busy: false });
      if (result[this.data.templateId] !== 'accept') { this.setData({ error: '未订阅微信通知，可以设置站内提醒' }); return; }
      this._accepted = true; this.schedule('wechat');
    }, fail: () => { if (this._active) this.setData({ busy: false, error: '未完成订阅，可以设置站内提醒' }); } });
  },
  async schedule(channel) {
    if (this.data.busy || !this.data.loaded || !this.data.event) return;
    this.setData({ busy: true, error: '' });
    try {
      const dueAt = Date.parse(this.data.date + 'T' + this.data.time + ':00+08:00');
      if (!Number.isFinite(dueAt) || dueAt < Date.now() + 60000) throw new Error('请选择一分钟以后的时间');
      if (this._channel !== channel) this._requestId = null;
      this._channel = channel; this._requestId = this._requestId || uid('reminder');
      await this._repo.sync();
      await cloud.call('reminderSchedule', { personId: this._personId, eventId: this.data.event.id, dueAt, channel, requestId: this._requestId, templateId: this.data.templateId, subscription: this._accepted ? 'accept' : '' });
      this._requestId = null; this._accepted = false;
      if (this._active) { this.setData({ event: null }); this._eventId = ''; wx.showToast({ title: '提醒已设置' }); await this.reload(); }
    } catch (e) { if (this._active) this.setData({ error: e.message }); }
    finally { if (this._active) this.setData({ busy: false }); }
  },
  async reload() { const result = await reminders.list(); if (this._active) this.setData(result); },
  async cancel(e) {
    if (this.data.busy) return; this.setData({ busy: true, error: '' });
    try { await cloud.call('reminderCancel', { personId: this._personId, eventId: e.currentTarget.dataset.id }); await this.reload(); }
    catch (e) { if (this._active) this.setData({ error: e.message }); } finally { if (this._active) this.setData({ busy: false }); }
  },
  reschedule(e) { const event = this._repo.read().events.find(x => x.id === e.currentTarget.dataset.id && x.status === 'confirmed'); if (event) { this._requestId = null; this._accepted = false; this.setData({ event: { id: event.id, title: event.title, question: event.nextQuestion || '' }, ...reminders.dateParts(Date.now() + 86400000) }); } },
  story(e) { openPage(this, { url: '/pages/event-detail/index?id=' + e.currentTarget.dataset.id }); },
  onHide() { this._active = false; this.setData({ busy: false }); }, onUnload() { this._active = false; }
}));
