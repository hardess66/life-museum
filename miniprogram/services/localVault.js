// 文件写完后才切换小型 Storage 指针；状态与待同步操作在同一提交中。
const { clone, failure } = require('./operations');
function createVault(platform, options = {}) {
  let fs, root;
  try {
    fs = platform.getFileSystemManager();
    if (!fs || !platform.env || !platform.env.USER_DATA_PATH) throw new Error('filesystem unavailable');
    root = platform.env.USER_DATA_PATH + '/life-v2';
  } catch (e) { failure('STORAGE_UNAVAILABLE', '本机文件存储暂不可用，请重新点击微信登录；若仍失败，请更新微信后重试'); }
  const maxBytes = options.maxBytes || 20 * 1024 * 1024;
  let activeScope = null;
  try { fs.mkdirSync(root, true); } catch (e) { /* 目录已存在；真正写入失败时明确报错。 */ }
  const pointerKey = scope => 'life.v2.' + scope;
  function read(scope) {
    let pointer;
    try { pointer = platform.getStorageSync(pointerKey(scope)); } catch (e) { failure('STORAGE_READ', '无法读取本机资料索引，请勿清除数据'); }
    if (!pointer) return null;
    try { return JSON.parse(fs.readFileSync(pointer.path, 'utf8')); } catch (e) { failure('STORAGE_READ', '本机资料文件不可用，请勿清除数据，可联网恢复已同步资料'); }
  }
  function write(scope, data) {
    const key = pointerKey(scope), path = root + '/' + scope + '-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.json';
    const old = platform.getStorageSync(key);
    const text = JSON.stringify(data);
    try { fs.writeFileSync(path, text, 'utf8'); platform.setStorageSync(key, { path }); }
    catch (e) { try { fs.unlinkSync(path); } catch (ignored) {} failure('STORAGE_WRITE', '本机保存失败，内容尚未保存；请释放空间后重试'); }
    if (old && old.path !== path) { try { fs.unlinkSync(old.path); } catch (ignored) {} }
    // 只淘汰已同步的非当前人物。待提交、冲突、迁移任务与冲突存档永不自动删除。
    try {
      const index = platform.getStorageSync('life.vault.index') || {};
      index[scope] = { bytes: text.length * 3, usedAt: Date.now(), protected: !scope.startsWith('person_') || !data.lastSyncAt || !!(data.operations && data.operations.length) || !!data.conflict || !!(data.archives && data.archives.length) };
      let total = Object.values(index).reduce((n, item) => n + item.bytes, 0);
      for (const [target, item] of Object.entries(index).sort((a, b) => a[1].usedAt - b[1].usedAt)) {
        if (total <= maxBytes) break;
        if (target === scope || target === activeScope || item.protected) continue;
        const pointer = platform.getStorageSync(pointerKey(target));
        platform.removeStorageSync(pointerKey(target));
        if (pointer) { try { fs.unlinkSync(pointer.path); } catch (ignored) {} }
        total -= item.bytes; delete index[target];
      }
      platform.setStorageSync('life.vault.index', index);
    } catch (ignored) { /* 正文提交已完成，缓存维护失败不能回报正文未保存。 */ }
    return clone(data);
  }
  return { read, write, setActiveScope(scope) { activeScope = scope; } };
}
module.exports = { createVault };
