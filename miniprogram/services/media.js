const cloud = require('./cloudClient');
function assetId(fileID) { const match = /\/(asset_[a-f0-9]{40})\.mp3$/.exec(fileID); if (!match) throw new Error('云端原声标识不正确'); return match[1]; }
function key() { const session = require('./account').snapshot(); if (!session) throw new Error('请先登录'); return 'life.media.' + session.user.id; }
function available(path) { try { wx.getFileSystemManager().accessSync(path); return true; } catch (e) { return false; } }
function trim(cache, storageKey, keep) {
  const accounts = wx.getStorageSync('life.media.accounts') || [];
  if (!accounts.includes(storageKey)) accounts.push(storageKey);
  const caches = {}, entries = [];
  for (const accountKey of accounts) { const items = accountKey === storageKey ? cache : wx.getStorageSync(accountKey) || {}; caches[accountKey] = items; for (const [id, item] of Object.entries(items)) entries.push({ accountKey, id, item }); }
  let total = entries.reduce((n, x) => n + (Number(x.item.size) || 0), 0);
  for (const { accountKey, id, item } of entries.sort((a, b) => a.item.usedAt - b.item.usedAt)) {
    if (total <= 50 * 1024 * 1024) break;
    if (accountKey === storageKey && id === keep) continue;
    try { wx.getFileSystemManager().unlinkSync(item.path); } catch (ignored) {}
    total -= item.size; delete caches[accountKey][id];
  }
  for (const accountKey of accounts) wx.setStorageSync(accountKey, caches[accountKey]);
  wx.setStorageSync('life.media.accounts', accounts);
}
function registerOriginal(fileID, path, userId) {
  if (!available(path)) return;
  const storageKey = 'life.media.' + userId, cache = wx.getStorageSync(storageKey) || {};
  const stat = wx.getFileSystemManager().statSync(path);
  cache[fileID] = { path, size: stat.size, usedAt: Date.now() }; trim(cache, storageKey, fileID);
}
async function resolve(path, personId) {
  const account = require('./account');
  const context = () => personId ? account.personContext(personId) : account.active();
  if (context().permission !== 'owner') {
    await account.refresh(); context();
    if (String(path).startsWith('cloud://')) { const result = await cloud.call('assetURL', { assetId: assetId(path) }); return result.url; }
  }
  if (!String(path).startsWith('cloud://')) {
    if (available(path)) return path;
    const repo = account.forContext(context()), journal = repo.journal();
    const record = journal.state.records.find(r => journal.localAudio[r.id] === path && String(r.audioPath).startsWith('cloud://'));
    if (!record) throw new Error('原声文件不可用，请检查是否已同步到云端');
    return resolve(record.audioPath, personId);
  }
  const storageKey = key(), cache = wx.getStorageSync(storageKey) || {}, found = cache[path];
  if (found && available(found.path)) { found.usedAt = Date.now(); wx.setStorageSync(storageKey, cache); return found.path; }
  const result = await cloud.call('assetURL', { assetId: assetId(path) });
  const file = await new Promise((resolve, reject) => wx.downloadFile({ url: result.url, success: r => r.statusCode === 200 ? resolve(r.tempFilePath) : reject(new Error('原声下载失败，请重试')), fail: () => reject(new Error('原声下载失败，请检查网络和下载合法域名')) }));
  const target = wx.env.USER_DATA_PATH + '/cache-' + assetId(path) + '-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.mp3';
  await new Promise((resolve, reject) => wx.getFileSystemManager().saveFile({ tempFilePath: file, filePath: target, success: resolve, fail: () => reject(new Error('原声缓存失败，请释放设备空间')) }));
  const latest = wx.getStorageSync(storageKey) || {};
  latest[path] = { path: target, size: result.size, usedAt: Date.now() }; trim(latest, storageKey, path); return target;
}
function forget(fileIDs, localPaths, userId) {
  const storageKey = 'life.media.' + userId, cache = wx.getStorageSync(storageKey) || {};
  const paths = new Set(localPaths);
  for (const id of fileIDs) { if (cache[id]) paths.add(cache[id].path); delete cache[id]; }
  const fs = wx.getFileSystemManager(), root = wx.env.USER_DATA_PATH + '/';
  for (const path of paths) {
    if (!String(path).startsWith(root)) continue;
    if (available(path)) fs.unlinkSync(path);
  }
  wx.setStorageSync(storageKey, cache);
}
module.exports = { resolve, assetId, registerOriginal, forget };
