const { openPage } = require('../../utils/navigation');
const { readablePage } = require('../../services/reading');
const { getRepository } = require('../../services/repository');
const { guard, notify, openRecord } = require('../../utils/page');
const { groupEvents } = require('../../utils/events');
const { updateView, eventCards } = require('../../utils/view');
Page(readablePage({
  data: { person: null, museum: null, view: 'exhibit', dated: [], undated: [], hasMore: false, museumName: '', error: '' },
  onShow() { this.reload(); },
  reload() { try { const s = guard(); if (!s) return; if (this.data.person && this.data.person.id !== s.person.id) this._limit = 12; const events = s.events.filter(e => e.status === 'confirmed' && s.museum && e.museumId === s.museum.id); this._grouped = groupEvents(events); updateView(this, { person: s.person, museum: s.museum, count: events.length, museumName: s.museum ? s.museum.name : s.person.name + '的人生博物馆', error: '' }); this.renderEvents(); } catch (e) { this.setData({ error: e.message }); } },
  renderEvents() { const limit = this._limit || 12, dated = eventCards(this._grouped.dated.slice(0, limit)), undated = eventCards(this._grouped.undated.slice(0, Math.max(0, limit - this._grouped.dated.length))); updateView(this, { dated, undated, hasMore: this.data.count > dated.length + undated.length }, ['dated', 'undated']); },
  more() { if (!this.data.hasMore) return; this._limit = (this._limit || 12) + 12; this.renderEvents(); },
  onReachBottom() { this.more(); },
  name(e) { this.setData({ museumName: e.detail.value }); },
  create() { try { getRepository().createMuseum(this.data.museumName); this.reload(); wx.showToast({ title: '博物馆已创建' }); } catch (e) { notify(e); } },
  toggle(e) { this.setData({ view: e.currentTarget.dataset.view }); },
  begin() { openPage(this, { url: '/pages/guided/index?input=voice' }); },
  write() { openRecord(null, 'text', this); }, speak() { openRecord(null, 'voice', this); },
  detail(e) { openPage(this, { url: '/pages/event-detail/index?id=' + e.currentTarget.dataset.id }); }
}));
