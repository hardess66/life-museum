const { readablePage } = require('../../services/reading');
const { getRepository } = require('../../services/repository');
const { guard, notify, openRecord } = require('../../utils/page');
const { groupEvents } = require('../../utils/events');
Page(readablePage({
  data: { person: null, museum: null, view: 'exhibit', dated: [], undated: [], museumName: '', error: '' },
  onShow() { this.reload(); },
  reload() { try { const s = guard(); if (!s) return; const events = s.events.filter(e => e.status === 'confirmed' && s.museum && e.museumId === s.museum.id); this.setData(Object.assign({ person: s.person, museum: s.museum, count: events.length, museumName: s.museum ? s.museum.name : s.person.name + '的人生博物馆', error: '' }, groupEvents(events))); } catch (e) { this.setData({ error: e.message }); } },
  name(e) { this.setData({ museumName: e.detail.value }); },
  create() { try { getRepository().createMuseum(this.data.museumName); this.reload(); wx.showToast({ title: '博物馆已创建' }); } catch (e) { notify(e); } },
  toggle(e) { this.setData({ view: e.currentTarget.dataset.view }); },
  write() { openRecord(null, 'text'); }, speak() { openRecord(null, 'voice'); },
  detail(e) { wx.navigateTo({ url: '/pages/event-detail/index?id=' + e.currentTarget.dataset.id }); }
}));
