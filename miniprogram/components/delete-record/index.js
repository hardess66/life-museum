const account = require('../../services/account');
Component({
  properties: { recordId: String, disabled: Boolean },
  data: { visible: false, busy: false, error: '' },
  methods: {
    open() { if (this.properties.disabled) return; this.setData({ visible: true, error: '' }); if (wx.hideKeyboard) wx.hideKeyboard(); },
    cancel() { if (!this.data.busy) this.setData({ visible: false }); },
    block() {},
    async confirm() {
      if (this.data.busy) return;
      this.setData({ busy: true, error: '' });
      try {
        this.triggerEvent('beforedelete');
        await account.getRepository().deleteRecord(this.properties.recordId);
        this.triggerEvent('deleted');
        this.setData({ visible: false });
        wx.showToast({ title: '已同步删除', icon: 'success' });
        wx.reLaunch({ url: '/pages/life/index' });
      } catch (e) { this.setData({ error: e.message || '删除尚未完成，请保持联网后重试' }); }
      finally { this.setData({ busy: false }); }
    }
  }
});
