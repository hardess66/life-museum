const account = require('../../services/account');
Component({
  properties: { recordId: String, disabled: Boolean, hideEntry: Boolean, stay: Boolean },
  data: { visible: false, busy: false, error: '' },
  methods: {
    open() {
      if (this.properties.disabled) return;
      let supplemental = false, correction = false;
      try { const state = account.getRepository().read(); supplemental = state.events.some(e => (e.supplements || []).some(part => part.recordId === this.properties.recordId)); correction = state.records.some(r => r.id === this.properties.recordId && r.correction); } catch (e) { /* Permission is checked again before deletion. */ }
      this.setData({ visible: true, supplemental, correction, error: '' }); wx.hideKeyboard();
    },
    cancel() { if (!this.data.busy) this.setData({ visible: false }); },
    block() {},
    async confirm() {
      if (this.data.busy) return;
      this.setData({ busy: true, error: '' });
      try {
        const repository = account.getRepository(), recordId = this.properties.recordId;
        this.triggerEvent('beforedelete');
        await repository.deleteRecord(recordId);
        this.triggerEvent('deleted');
        this.setData({ visible: false });
        wx.showToast({ title: '已同步删除', icon: 'success' });
        if (!this.properties.stay) wx.reLaunch({ url: '/pages/life/index' });
      } catch (e) { this.triggerEvent('deletefailed'); this.setData({ error: e.message || '删除尚未完成，请保持联网后重试' }); }
      finally { this.setData({ busy: false }); }
    }
  }
});
