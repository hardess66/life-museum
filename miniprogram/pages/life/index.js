const { guard, openRecord } = require('../../utils/page');
const { groupEvents } = require('../../utils/events');
const account = require('../../services/account');
Page({
  data: { person: null, count: 0, dated: [], undated: [], error: '' },
  onShow() { this.reload(); this._unsubscribe = account.subscribe(() => this.reload()); try { account.getRepository().sync().catch(() => {}); } catch (e) {} },
  onHide() { if (this._unsubscribe) this._unsubscribe(); this._unsubscribe = null; },
  reload() { try { const s = guard(); if (!s) return; const session = account.snapshot(), family = session && session.families.find(f => f.id === session.familyId); const events = s.events.filter(e => e.status === 'confirmed'); this.setData(Object.assign({ person: s.person, familyName: family && family.name || '我的家族', initial: s.person.name.slice(0, 1), count: events.length, syncLabel: getRepositoryStatus(), error: '' }, groupEvents(events))); } catch (e) { this.setData({ error: e.message }); } },
  write() { openRecord(null, 'text'); }, speak() { openRecord(null, 'voice'); }, records() { wx.navigateTo({ url: '/pages/records/index' }); },
  detail(e) { wx.navigateTo({ url: '/pages/event-detail/index?id=' + e.currentTarget.dataset.id }); },
  profile() { wx.navigateTo({ url: '/pages/profile/index' }); },
  family() { wx.navigateTo({ url: '/pages/family/index' }); },
  sync() { wx.navigateTo({ url: '/pages/sync/index' }); }
});
function getRepositoryStatus() { try { return account.getRepository().status().label; } catch (e) { return '等待同步'; } }
