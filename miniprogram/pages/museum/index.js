const { readablePage } = require('../../services/reading');
const { openPage } = require('../../utils/navigation');
const { guard, openRecord } = require('../../utils/page');
const { groupEvents } = require('../../utils/events');
const { previewEvents, updateView } = require('../../utils/presentation');
Page(readablePage({
  data: { person: null, view: 'exhibit', dated: [], undated: [], count: 0, hasMore: false, error: '' },
  onShow() { this.reload(); },
  reload() { try { const s = guard(); if (!s) return; if (this._personId !== s.person.id) { this._personId = s.person.id; this._limit = 12; } const events = s.events.filter(e => e.status === 'confirmed'), grouped = groupEvents(events); this._dated = previewEvents(grouped.dated); this._undated = previewEvents(grouped.undated); updateView(this, { person: { id: s.person.id, name: s.person.name }, count: events.length, error: '' }); this.render(); } catch (e) { this.setData({ error: e.message }); } },
  render() { const limit = this._limit || 12, dated = this._dated || [], undated = this._undated || []; updateView(this, { dated: dated.slice(0,limit), undated: undated.slice(0,Math.max(0,limit-dated.length)), hasMore: dated.length + undated.length > limit }); },
  more() { this._limit = (this._limit || 12) + 12; this.render(); },
  onReachBottom() { if (this.data.hasMore) this.more(); },
  toggle(e) { const view = e.currentTarget.dataset.view; if (view !== this.data.view) this.setData({ view }); },
  write() { openRecord(null, 'text', this); }, speak() { openRecord(null, 'voice', this); },
  begin() { openPage(this, { url: '/pages/guided/index?input=voice' }); },
  detail(e) { openPage(this, { url: '/pages/event-detail/index?id=' + e.currentTarget.dataset.id }); }
}));
