const { openPage } = require('../../utils/navigation');
const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
const cloud = require('../../services/cloudClient');
const { uid } = require('../../services/repository');
const { modal } = require('../../utils/page');
const fmt = n => n ? new Date(n).toLocaleString() : '尚未完成';
Page(readablePage({
  data: { person: null, status: {}, busy: false, error: '', versions: [], backups: [], hasLegacy: false, familyId: null },
  onLoad(q) { this._familyId = q.familyId; },
  onShow() { if (!account.snapshot()) { wx.reLaunch({ url: '/pages/login/index' }); return; } this.render(); this._unsubscribe = account.subscribe(() => this.render()); },
  onHide() { if (this._unsubscribe) this._unsubscribe(); this._unsubscribe = null; },
  render() { const s = account.snapshot(); if (!s) return; try { this._repo = account.getRepository(); } catch (e) { this._repo = null; } const status = this._repo ? this._repo.status() : {}; this.setData({ person: this._repo && this._repo.read().person, status, lastSync: fmt(status.lastSyncAt), hasLegacy: !!account.legacy(), familyId: this._familyId || s.familyId || (s.families[0] && s.families[0].id) }); },
  async work(fn) { if (this.data.busy) return; this.setData({ busy: true, error: '' }); try { await fn(); } catch (e) { this.setData({ error: e.message || "操作未完成，请检查网络和设备存储后重试" }); } finally { this.render(); this.setData({ busy: false }); } },
  sync() { return this.work(async () => { await account.syncAll(); wx.showToast({ title: '同步完成', icon: 'success' }); }); },
  async resolve(e) { const choice = e.currentTarget.dataset.choice; const r = await modal({ title: choice === 'local' ? '保留本机修改并重新提交？' : '使用云端版本？', content: choice === 'local' ? '本机待同步操作会在云端最新资料上重新执行，同一字段可能被本机修改覆盖。两份资料会先保存在本机冲突存档中。' : '本机待同步操作会停止提交。两份资料会先存入本机冲突存档，可用导出按钮取回。' }); if (r.confirm) return this.work(async () => { this._repo.resolve(choice); await this._repo.sync(); }); },
  history() { return this.work(async () => { const personId = this._repo.context.personId; const [h, b] = await Promise.all([cloud.call('history', { personId }), cloud.call('backups', { personId })]); this.setData({ versions: h.versions.map(x => ({ ...x, date: fmt(x.preservedAt) })), backups: b.backups.map(x => ({ ...x, date: fmt(x.preservedAt) })) }); }); },
  backup() { return this.work(async () => { await this._repo.sync(); await cloud.call('backup', { personId: this._repo.context.personId }); wx.showToast({ title: '压缩备份已保存', icon: 'success' }); }); },
  async restore(e) { const item = e.currentTarget.dataset; const r = await modal({ title: '恢复这个版本？', content: '会先同步本机修改，再用所选版本恢复此人物。当前云端版本也会保留在历史中，可再次恢复。' }); if (!r.confirm) return; return this.work(async () => { await this._repo.sync(); const key = item.backup || 'r' + item.revision; this._restoreRequests = this._restoreRequests || {}; this._restoreRequests[key] = this._restoreRequests[key] || uid('restore'); await cloud.call('restore', { personId: this._repo.context.personId, baseRevision: this._repo.journal().revision, revision: Number(item.revision), backupId: item.backup || null, requestId: this._restoreRequests[key] }); await this._repo.sync(); delete this._restoreRequests[key]; wx.showToast({ title: '已恢复', icon: 'success' }); }); },
  async migrate() { const r = await modal({ title: '导入旧版本机资料', content: '将原来的故事、原声和节点导入当前家族中的一个新人物。请确认这些资料属于你；原本机数据会继续保留。失败后可重试，不会重复创建。' }); if (r.confirm) return this.work(async () => { await require('../../services/migration').migrate(this.data.familyId); wx.showToast({ title: '已迁移并同步', icon: 'success' }); }); },
  export(e) { return this.work(async () => { const legacy = e && e.currentTarget.dataset.legacy; const value = legacy ? { legacy: account.legacy() } : this._repo ? this._repo.journal() : { legacy: account.legacy() }; const vault = account.getVault(); if (value.archives) value.conflictArchives = value.archives.map(x => ({ ...x, data: vault.read(x.scope) })); const path = wx.env.USER_DATA_PATH + '/life-export-' + Date.now() + '.json'; wx.getFileSystemManager().writeFileSync(path, JSON.stringify(value, null, 2), 'utf8'); if (!wx.shareFileMessage) throw new Error('当前微信版本不支持文件分享，请更新微信；导出文件已保存在本机'); await wx.shareFileMessage({ filePath: path, fileName: '人生博物馆资料.json' }); }); },
  family() { openPage(this, { url: '/pages/family/index' }); }
}));
