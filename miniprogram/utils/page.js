const { getRepository } = require('../services/repository');
const { openPage } = require('./navigation');
const STATUS = { draft: '草稿', saved: '已保存', pending: '待确认', organized: '已整理' };
function notify(error) { wx.showModal({ title: '暂时无法完成', content: error.message || '请稍后重试', showCancel: false }); }
function guard() {
  try { const state = getRepository().read(); if (!state.person) { wx.redirectTo({ url: '/pages/profile/index?first=1' }); return null; } return state; }
  catch (e) { if (e.code === 'LOGIN_REQUIRED') { wx.reLaunch({ url: '/pages/login/index' }); return null; } if (e.code === 'PERSON_REQUIRED') { wx.reLaunch({ url: '/pages/family/index' }); return null; } throw e; }
}
function recordView(r) { const d = new Date(r.updatedAt); return Object.assign({}, r, { displayTitle: r.title || (r.sourceType === 'voice' ? '一段原声记忆' : '一段人生往事'), statusLabel: STATUS[r.status], dateLabel: d.getFullYear() + '.' + (d.getMonth() + 1) + '.' + d.getDate(), snippet: r.currentText.slice(0, 75) || (r.guidance ? '从一个问题开始，随时可以继续讲述' : r.sourceType === 'voice' ? '声音已留存，等待转成文字' : '尚未填写正文') }); }
function modal(options) { return new Promise(resolve => wx.showModal(Object.assign({}, options, { success: resolve, fail: () => resolve({ confirm: false }) }))); }
function openRecord(id, type, page = {}) {
  const state = getRepository().read(), record = id && state.records.find(r => r.id === id);
  const parent = record && record.guidanceParent && state.records.find(r => r.id === record.guidanceParent.recordId && r.correction);
  openPage(page, { url: parent ? '/pages/revise/index?id=' + parent.id + '&source=' + record.id : '/pages/' + (record && record.correction ? 'revise' : record && record.guidance ? 'life' : type === 'voice' ? 'voice' : 'editor') + '/index' + (id ? '?id=' + encodeURIComponent(id) : '') });
}
module.exports = { notify, guard, recordView, modal, openRecord };
