const { openPage } = require('../utils/navigation');
const { getRepository, emptyTime } = require('./repository');
const api = require('./apiClient');
const { guard, notify } = require('../utils/page');
const failedDrafts = new Map();
function editorDefinition(sourceType) {
  return {
    data: { person: null, record: null, title: '', text: '', large: true, saveState: '草稿', error: '', extracting: false, canManualOrganize: false, count: 0, remaining: 10000 },
    onLoad(q) { this._query = q; this._active = true; this.initialize(); },
    initialize() {
      try {
        const s = guard(); if (!s) return;
        const record = this._query && this._query.id ? s.records.find(r => r.id === this._query.id) : getRepository().createRecord(sourceType, sourceType === 'voice' && this._query ? this._query.guide : null);
        if (!record) throw new Error('记录不存在，请返回我的记录');
        this._id = record.id; this._dirty = false;
        this.setData({ person: s.person, record, title: record.title, text: record.currentText, count: record.currentText.length, remaining: 10000 - record.currentText.length, saveState: record.status === 'draft' ? '草稿已保存' : '已保存到本机', error: '' });
        const recovery = failedDrafts.get(record.id);
        if (recovery) { this._dirty = true; this.setData({ title: recovery.title, text: recovery.text, count: recovery.text.length, remaining: 10000 - recovery.text.length, saveState: '恢复了尚未保存的内容', error: '上次保存失败，已在本次运行中找回内容，请释放空间后重试保存。关闭小程序前请保存或复制正文。' }); }
      } catch (e) { this.setData({ error: e.message }); }
    },
    retryInit() { this.initialize(); if (this._id && sourceType === 'voice') this.onShow(); },
    onShow() { this._active = true; },
    edit(e) {
      const key = e.currentTarget.dataset.field;
      this.setData(Object.assign({ [key]: e.detail.value, saveState: '尚未保存' }, key === 'text' ? { count: e.detail.value.length, remaining: 10000 - e.detail.value.length } : {}));
      this._dirty = true; clearTimeout(this._draftTimer);
      if (wx.enableAlertBeforeUnload) wx.enableAlertBeforeUnload({ message: '当前内容尚未保存，离开前请确认已保存成功。' });
      this._draftTimer = setTimeout(() => this.flush(false), 650);
    },
    font() { this.setData({ large: !this.data.large }); },
    flush(explicit) {
      clearTimeout(this._draftTimer);
      if (!this._id || (!this._dirty && !explicit)) return this.data.record;
      try {
        const record = getRepository().saveRecord(this._id, { title: this.data.title, currentText: this.data.text }, explicit);
        this._dirty = false; failedDrafts.delete(this._id); if (wx.disableAlertBeforeUnload) wx.disableAlertBeforeUnload(); this.setData({ record, saveState: explicit ? '已保存到本机' : '草稿已保存', error: '' }); return record;
      } catch (e) { failedDrafts.set(this._id, { title: this.data.title, text: this.data.text }); this.setData({ saveState: '保存失败，请重试', error: e.message }); return null; }
    },
    save() { if (this.flush(true)) wx.showToast({ title: '记录已保存' }); },
    async extract() {
      if (this.data.extracting) return;
      if (!this.data.text.trim()) { this.setData({ error: '请先写下一段正文，或将原声转成文字' }); return; }
      const record = this.flush(true); if (!record) return;
      const person = { name: this.data.person.name, birthYear: this.data.person.birthYear, bio: this.data.person.bio };
      this.setData({ extracting: true, error: '', canManualOrganize: false });
      try {
        this._request = api.extract({ text: record.currentText, person, inputVersion: record.inputVersion, recordId: record.id });
        const result = await this._request;
        if (!this._active) return;
        // 包括尚未到防抖时间的新输入也先落盘，再做版本比较。
        if (!this.flush(false)) return;
        if (result.inputVersion !== record.inputVersion) throw new Error('整理结果关联的版本不正确，请重试');
        const batch = getRepository().storeBatch(record.id, record.inputVersion, record.currentText, result.events, false);
        openPage(this, { url: '/pages/confirm/index?id=' + batch.id });
      } catch (e) { if (this._active) this.setData({ error: e.message, canManualOrganize: true }); }
      finally { this._request = null; if (this._active) this.setData({ extracting: false }); }
    },
    manualOrganize() {
      if (this.data.extracting || !this.data.text.trim()) return;
      const record = this.flush(true); if (!record) return;
      try {
        const candidate = { title: record.title || '一段待整理的记忆', type: '日常', time: emptyTime(), location: null, people: [], summary: record.currentText.slice(0, 1500), evidenceQuote: record.currentText, issues: ['此卡由你手动整理，请核对内容后确认。'], manual: true };
        const batch = getRepository().storeBatch(record.id, record.inputVersion, record.currentText, [candidate], false);
        openPage(this, { url: '/pages/confirm/index?id=' + batch.id });
      } catch (e) { this.setData({ error: e.message }); }
    },
    detail() { if (!this.flush(false)) return; openPage(this, { url: '/pages/record-detail/index?id=' + this._id }); },
    leaveEditor() {
      const saved = this.flush(false);
      if (!saved && this._id) wx.showToast({ title: '保存失败，请返回重试', icon: 'none', duration: 3000 });
      this._active = false; clearTimeout(this._draftTimer);
      if (this._request) this._request.abort(); this._request = null;
      this.setData({ extracting: false });
    },
    onHide() { this.leaveEditor(); },
    onUnload() { this.leaveEditor(); }
  };
}
module.exports = { editorDefinition };
