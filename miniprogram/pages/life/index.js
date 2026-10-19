const { guard, openRecord } = require('../../utils/page');
const { eventView } = require('../../utils/events');
const { previewEvents, latestDraft, updateView } = require('../../utils/presentation');
const account = require('../../services/account');
const { readablePage } = require('../../services/reading');
const { openPage } = require('../../utils/navigation');
const { latestGuided } = require('../../services/guidance');
Page(readablePage({
  data: { person: null, count: 0, recent: [], resume: null, error: '' },
  onShow() { this.reload(); if (this._unsubscribe) this._unsubscribe(); this._unsubscribe = account.subscribe(() => { clearTimeout(this._reloadTimer); this._reloadTimer = setTimeout(() => this.reload(), 80); }); try { account.getRepository().sync().catch(() => {}); } catch (e) {} },
  onHide() { if (this._unsubscribe) this._unsubscribe(); this._unsubscribe = null; clearTimeout(this._reloadTimer); },
  onUnload() { this.onHide(); },
  reload() { try { const s = guard(); if (!s) return; const events = s.events.filter(e => e.status === 'confirmed'); updateView(this, { person: { id: s.person.id, name: s.person.name }, initial: s.person.name.slice(0, 1), count: events.length, recent: previewEvents(events.slice().sort((a,b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 3).map(eventView)), resume: latestDraft(s), syncLabel: account.getRepository().status().label, error: '' }); } catch (e) { this.setData({ error: e.message }); } },
  begin() { try { const s = guard(); if (!s) return; const r = latestGuided(s.records); openPage(this, { url: '/pages/guided/index?' + (r ? 'id=' + r.id + '&' : '') + 'input=voice' }); } catch (e) { this.setData({ error: e.message }); } },
  write() { openRecord(null, 'text', this); }, speak() { openRecord(null, 'voice', this); },
  continueStory() { const r = this.data.resume; if (r) openRecord(r.id, r.sourceType, this); },
  records() { openPage(this, { url: '/pages/records/index' }); },
  detail(e) { openPage(this, { url: '/pages/event-detail/index?id=' + e.currentTarget.dataset.id }); },
  profile() { openPage(this, { url: '/pages/profile/index' }); },
  family() { openPage(this, { url: '/pages/family/index' }); },
  sync() { openPage(this, { url: '/pages/sync/index' }); },
  museum() { wx.switchTab({ url: '/pages/museum/index' }); }
}));
