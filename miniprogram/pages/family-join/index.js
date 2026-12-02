const { readablePage } = require('../../services/reading');
const cloud = require('../../services/cloudClient');
const account = require('../../services/account');
Page(
  readablePage({
    data: { code: '', requests: [], busy: false, error: '' },
    onLoad(q) {
      this.setData({ code: q.code || q.scene || '' });
    },
    async onShow() {
      try {
        if (!account.snapshot()) await account.login();
        await this.status();
      } catch (e) {
        if (e.code === 'PHONE_REQUIRED')
          wx.redirectTo({ url: '/pages/login/index?join=' + encodeURIComponent(this.data.code || 'start') });
        else this.setData({ error: e.message });
      }
    },
    async status() {
      try {
        const { requests } = await cloud.call('myJoinStatus');
        this.setData({ requests, error: '' });
      } catch (e) {
        this.setData({ error: e.message });
      }
    },
    scan() {
      wx.scanCode({
        success: (r) => {
          const m = String(r.path || r.result || '').match(/(?:scene=|code=|^)(\d{6})(?:$|&)/);
          if (m) this.setData({ code: m[1], error: '' });
          else this.setData({ error: '请扫描家庭二维码' });
        }
      });
    },
    async submit(e) {
      if (this.data.busy) return;
      this.setData({ busy: true, error: '' });
      try {
        await cloud.call('requestJoin', e.detail.value);
        await this.status();
      } catch (e) {
        this.setData({ error: e.message });
      } finally {
        this.setData({ busy: false });
      }
    },
    async enter(e) {
      try {
        const r = this.data.requests[e.currentTarget.dataset.index],
          session = await account.refresh();
        const family = session.families.find((f) => f.id === r.familyId);
        if (family && family.people.some((p) => p.id === r.personId && p.permission !== 'none')) {
          await account.select(family.id, r.personId);
          wx.reLaunch({ url: '/pages/life/index' });
        } else wx.reLaunch({ url: '/pages/family/index' });
      } catch (e) {
        this.setData({ error: e.message });
      }
    }
  })
);
