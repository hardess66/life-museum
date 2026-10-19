const { readablePage } = require('../../services/reading');
const { getRepository } = require('../../services/repository');
const { notify } = require('../../utils/page');
const account = require('../../services/account');
const { uid } = require('../../services/repository');
Page(readablePage({
  data: { name: '', birthYear: '', bio: '', first: true, busy: false, error: '' },
  onLoad(q) { this._familyId = q.familyId; this._creating = q.create === '1'; if (!account.snapshot()) { wx.reLaunch({ url: '/pages/login/index' }); return; } if (this._creating) return; try { const s = getRepository().read(); if (s.person) this.setData({ name: s.person.name, birthYear: s.person.birthYear || '', bio: s.person.bio, first: false }); } catch (e) { notify(e); } },
  input(e) { this.setData({ [e.currentTarget.dataset.field]: e.detail.value }); },
  async save() {
    if (this.data.busy) return; this.setData({ busy: true, error: '' });
    try {
      const data = { name: this.data.name, birthYear: this.data.birthYear, bio: this.data.bio };
      if (this._creating) { this._requestId = this._requestId || uid('request'); const personId = await account.createPerson(data, this._requestId, this._familyId); await account.select(this._familyId, personId); }
      else getRepository().savePerson(data);
      wx.showToast({ title: this._creating ? '成员已添加' : '档案已保存' }); wx.switchTab({ url: '/pages/life/index' });
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  }
}));
