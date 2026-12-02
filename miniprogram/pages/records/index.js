const { openPage } = require('../../utils/navigation');
const { readablePage } = require('../../services/reading');
const { guard, openRecord } = require('../../utils/page');
const { libraryRecords, queryRecords } = require('../../services/library');
const { updateView } = require('../../utils/view');
Page(readablePage({
  data: { person: null, records: [], query: '', filter: 'all', resultCount: 0, totalCount: 0, hasMore: false, error: '' },
  onShow() { this.reload(); },
  reload() { try { const s = guard(); if (!s) return; if (this.data.person && this.data.person.id !== s.person.id) { this._limit = 20; this.setData({ query: '', filter: 'all' }); } this._items = libraryRecords(s); this.setData({ person: s.person, totalCount: this._items.length, error: '' }); this.applyQuery(); } catch (e) { this.setData({ error: e.message }); } },
  applyQuery() { clearTimeout(this._searchTimer); updateView(this, queryRecords(this._items || [], this.data.query, this.data.filter, this._limit || 20), ['records']); },
  search(e) { this.setData({ query: e.detail.value }); clearTimeout(this._searchTimer); this._searchTimer = setTimeout(() => { this._limit = 20; this.applyQuery(); }, 160); },
  confirmSearch() { clearTimeout(this._searchTimer); this._limit = 20; this.applyQuery(); },
  clearSearch() { clearTimeout(this._searchTimer); this._limit = 20; this.setData({ query: '' }); this.applyQuery(); },
  filter(e) { clearTimeout(this._searchTimer); this._limit = 20; this.setData({ filter: e.currentTarget.dataset.filter }); this.applyQuery(); },
  more() { if (!this.data.hasMore) return; this._limit = (this._limit || 20) + 20; this.applyQuery(); },
  onReachBottom() { this.more(); },
  onHide() { clearTimeout(this._searchTimer); }, onUnload() { clearTimeout(this._searchTimer); },
  recordMenu(e) {
    this._ignoreTapUntil = Date.now() + 500;
    const id = e.currentTarget.dataset.id;
    if (!require('../../services/account').canDeleteRecord(id)) { wx.showToast({ title: '没有删除这段记录的权限', icon: 'none' }); return; }
    wx.showActionSheet({ itemList: ['删除这段记录'], itemColor: '#b42318', success: () => this.setData({ deleteRecordId: id }, () => this.selectComponent('#list-delete').open()) });
  },
  recordDeleted() { this.reload(); },
  detail(e) { if (Date.now() < (this._ignoreTapUntil || 0)) return; const record = this.data.records.find(r => r.id === e.currentTarget.dataset.id); if (record) openPage(this, { url: require('../../services/account').canEditRecord(record.id) ? record.url : '/pages/record-detail/index?id=' + record.id }); },
  begin() { openPage(this, { url: '/pages/life/index?input=voice' }); },
  speak() { openRecord(null, 'voice', this); },
  write() { openRecord(null, 'text', this); }
}));
