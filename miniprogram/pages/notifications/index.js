const { readablePage } = require('../../services/reading');
const { openPage } = require('../../utils/navigation');
const account = require('../../services/account');
const cloud = require('../../services/cloudClient');
Page(readablePage({
  data: { notifications: [], loading: false, loaded: false, error: '', opening: false },
  onShow() { this._active = true; this.load(); },
  async load() {
    if (!account.snapshot()) { wx.reLaunch({ url: '/pages/login/index' }); return; }
    this.setData({ loading: true, error: '' });
    try {
      const result = await cloud.call('notifications'); if (!this._active) return;
      const rows = result.notifications.map(n => ({ ...n, when: new Date(n.dueAt + 8 * 3600000).toISOString().slice(0,16).replace('T',' ') }));
      this.setData({ notifications: rows, loaded: true });
      const unread = rows.filter(n => !n.read).map(n => ({ id: n.id, dueAt: n.dueAt, kind: n.kind || "reminder" }));
      for (let i = 0; i < unread.length; i += 100) await cloud.call('readNotifications', { items: unread.slice(i,i+100) });
    } catch (e) { if (this._active) this.setData({ error: e.message }); }
    finally { if (this._active) this.setData({ loading: false }); }
  },
  async story(e) {
    if (this.data.opening) return; this.setData({ opening: true, error: '' });
    try { const row = this.data.notifications.find(n => n.id === e.currentTarget.dataset.id); if (row.kind === 'family') { if (row.subKind === 'memorial' && row.personId) { await account.select(row.familyId, row.personId); openPage(this, { url: '/pages/memorials/index?personId=' + encodeURIComponent(row.personId) }); return; } openPage(this, { url:'/pages/family-manage/index?familyId=' + row.familyId }); return; } const target = row.kind === 'story' ? await cloud.call('storyNoticeResolve',{id:row.id}) : row.kind === 'comment' ? row : await cloud.call('reminderResolve', { reminderId: row.id }); if (!this._active) return; await account.select(target.familyId, target.personId); if (this._active) { if (target.eventId) openPage(this, { url: '/pages/event-detail/index?id=' + target.eventId }); else wx.reLaunch({ url: '/pages/museum/index?blessings=1' }); } }
    catch (e) { if (this._active) this.setData({ error: e.message }); }
    finally { if (this._active) this.setData({ opening: false }); }
  },
  onHide() { this._active = false; }, onUnload() { this._active = false; }
}));
