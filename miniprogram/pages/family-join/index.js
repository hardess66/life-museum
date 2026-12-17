const { readablePage } = require('../../services/reading');
const cloud = require('../../services/cloudClient');
const account = require('../../services/account');
const haptics = require('../../utils/haptics');

Page(
  readablePage({
    data: {
      code: '',
      codeReady: false,
      showManualCode: false,
      name: '',
      relation: '',
      requests: [],
      busy: false,
      error: ''
    },
    onLoad(q) {
      const code = (q && (q.code || q.scene)) || '';
      this.setData({ code, codeReady: /^\d{6}$/.test(code) });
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
    input(e) {
      this.setData({ [e.currentTarget.dataset.field]: e.detail.value });
    },
    toggleManualCode() {
      this.setData({ showManualCode: !this.data.showManualCode });
    },
    confirmCode() {
      const code = String(this.data.code || '').trim();
      if (!/^\d{6}$/.test(code)) {
        this.setData({ error: '请输入 6 位数字家庭码' });
        return;
      }
      haptics.tap();
      this.setData({ code, codeReady: true, error: '' });
    },
    resetCode() {
      this.setData({ codeReady: false, showManualCode: true, error: '' });
    },
    scan() {
      haptics.tap();
      wx.scanCode({
        success: (r) => {
          const m = String(r.path || r.result || '').match(/(?:scene=|code=|^)(\d{6})(?:$|&)/);
          if (m) this.setData({ code: m[1], codeReady: true, error: '' });
          else this.setData({ error: '请扫描家庭二维码' });
        }
      });
    },
    async submitJoin() {
      if (this.data.busy) return;
      this.setData({ busy: true, error: '' });
      try {
        await cloud.call('requestJoin', {
          code: this.data.code,
          name: this.data.name,
          relation: this.data.relation
        });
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
        } else wx.reLaunch({ url: '/pages/relations/index' });
      } catch (e) {
        this.setData({ error: e.message });
      }
    }
  })
);
