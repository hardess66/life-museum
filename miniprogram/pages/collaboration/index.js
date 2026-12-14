const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
const cloud = require('../../services/cloudClient');
const { modal } = require('../../utils/page');
Page(readablePage({
  data: { family: null, people: [], users: [], managedPeople: [], managedIndex: 0, targetIndex: 0, permissions: ['不可访问', '可查看', '可贡献'], invites: [], invitation: null, auditLogs: [], busy: false, loading: true, error: '' },
  onLoad(q) { this._familyId = q.familyId; this._personId = q.personId; },
  onShow() { this.reload(); },
  async reload() {
    if (!account.snapshot()) { wx.reLaunch({ url: '/pages/login/index' }); return; }
    this.setData({ loading: true, error: '' });
    try {
      await account.refresh(); const s = account.snapshot(), family = s.families.find(f => f.id === (this._familyId || s.familyId));
      if (!family) throw new Error('家族不存在'); this._familyId = family.id;
      const data = await cloud.call('collaborators', { familyId: family.id });
      this._users = data.users;
      const selectedInviteId = this._personId || (this.data.people[this.data.targetIndex] || {}).id;
      const invitePeople = family.people.filter(p => p.canInvite);
      const requestedIndex = data.people.findIndex(p => p.id === this._personId);
      this.setData({ family, requests: (data.requests || []).map(r => ({ ...r, personName: (family.people.find(p => p.id === r.personId) || {}).name || '新成员' })), people: invitePeople, targetIndex: Math.max(0, invitePeople.findIndex(p => p.id === selectedInviteId)), canInvite: data.canInvite, managedPeople: data.people, managedIndex: requestedIndex >= 0 ? requestedIndex : Math.min(this.data.managedIndex, Math.max(0, data.people.length - 1)), invites: data.invites.map(i => ({ ...i, date: new Date(i.expiresAt).toLocaleDateString() })) }); this._personId = null; this.renderUsers();
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ loading: false }); }
  },
  renderUsers() {
    const person = this.data.managedPeople[this.data.managedIndex];
    this.setData({ users: (this._users || []).map(u => ({ ...u, permissionIndex: ['none', 'view', 'contribute'].indexOf(person && u.grants[person.id] || 'none') })) });
    this.loadAuditLogs(person && person.id);
  },
  async loadAuditLogs(personId) {
    if (!personId) { this.setData({ auditLogs: [] }); return; }
    try {
      const res = await cloud.call('auditLogs', { scope: 'archive', personId, limit: 30 });
      const fmt = ts => new Date(ts + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
      this.setData({ auditLogs: (res.logs || []).map(row => ({ ...row, when: fmt(row.createdAt) })) });
    } catch (e) {
      this.setData({ auditLogs: [] });
    }
  },
  target(e) { this.setData({ targetIndex: Number(e.detail.value) }); },
  managed(e) { this.setData({ managedIndex: Number(e.detail.value) }); this.renderUsers(); },
  async generate() {
    if (this.data.busy) return; this.setData({ busy: true, error: '' });
    try { const target = this.data.people[this.data.targetIndex]; if (!target) throw new Error('请先添加一位家人'); const invitation = await cloud.call('createInvite', { familyId: this._familyId, target: target.id, claimPersonId: target.id, label: '本人' }); this.setData({ invitation }); await this.reload(); }
    catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  },
  onShareAppMessage() { const i = this.data.invitation; return i ? { title: '邀请你加入' + i.familyName, path: i.path } : { title: '人生博物馆', path: '/pages/login/index' }; },
  async copyLink() {
    if (this.data.busy || !this.data.invitation) return; this.setData({ busy: true, error: '' });
    try { const version = wx.getAccountInfoSync().miniProgram.envVersion; const result = await cloud.call('inviteLink', { token: this.data.invitation.token, envVersion: version }); wx.setClipboardData({ data: result.url }); }
    catch (e) { this.setData({ error: '暂时无法生成短链接，可点击“邀请微信好友”发送小程序卡片。' }); }
    finally { this.setData({ busy: false }); }
  },
  async revoke(e) {
    if (this.data.busy) return; const id = e.currentTarget.dataset.id;
    const answer = await modal({ title: '撤销邀请？', content: '好友将无法再通过这条邀请加入。' }); if (!answer.confirm) return;
    this.setData({ busy: true, error: '' });
    try { await cloud.call('revokeInvite', { familyId: this._familyId, id }); if (this.data.invitation && this.data.invitation.id === id) this.setData({ invitation: null }); await this.reload(); }
    catch (e) { this.setData({ error: e.message }); } finally { this.setData({ busy: false }); }
  },
  async review(e) {
    if (this.data.busy) return;
    const { id, approve } = e.currentTarget.dataset;
    const request = this.data.requests.find(r => r.id === id); if (!request) return;
    const answer = await modal({ title: approve ? '确认是本人？' : '拒绝申请？', content: request.name + ' → ' + request.personName }); if (!answer.confirm) return;
    this.setData({ busy: true, error: '' });
    try { await cloud.call('reviewJoin', { familyId: this._familyId, id, approve: !!approve }); await this.reload(); }
    catch (e) { this.setData({ error: e.message }); } finally { this.setData({ busy: false }); }
  },
  async transfer(e) {
    const person = this.data.managedPeople[this.data.managedIndex], userId = e.currentTarget.dataset.id;
    if (this.data.busy || !person) return;
    const answer = await modal({ title: '移交档案管理权？', content: '移交“' + person.name + '”的全部记忆、原文和录音。你将失去管理权。', confirmColor: '#B42318' }); if (!answer.confirm) return;
    this.setData({ busy: true, error: '' });
    try { await cloud.call('transferOwnership', { personId: person.id, userId }); await this.reload(); }
    catch (e) { this.setData({ error: e.message }); } finally { this.setData({ busy: false }); }
  },
  async permission(e) {
    if (this.data.busy) return; const person = this.data.managedPeople[this.data.managedIndex]; if (!person) return;
    const value = Number(e.detail.value), userId = e.currentTarget.dataset.id;
    const answer = await modal({ title: '更新记忆权限？', content: '“' + person.name + '”：' + this.data.permissions[value] + (value ? '（含原文、录音）' : '') });
    if (!answer.confirm) { this.renderUsers(); return; }
    this.setData({ busy: true, error: '' });
    try { await cloud.call('setPermission', { personId: person.id, userId, permission: ['none', 'view', 'contribute'][value] }); await this.reload(); }
    catch (e) { this.setData({ error: e.message }); } finally { this.setData({ busy: false }); }
  }
}));
