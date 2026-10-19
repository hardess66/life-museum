const { readablePage } = require('../../services/reading');
const { guard, recordView, openRecord } = require('../../utils/page');
Page(readablePage({
  data: { person: null, records: [], error: '' },
  onShow() { this.reload(); },
  reload() { try { const s = guard(); if (s) this.setData({ person: s.person, records: s.records.slice().sort((a, b) => b.updatedAt - a.updatedAt).map(recordView), error: '' }); } catch (e) { this.setData({ error: e.message }); } },
  detail(e) { wx.navigateTo({ url: '/pages/record-detail/index?id=' + e.currentTarget.dataset.id }); },
  write() { openRecord(null, 'text'); }
}));
