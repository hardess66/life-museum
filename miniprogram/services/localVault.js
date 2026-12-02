// 文件写完后才切换小型 Storage 指针；状态与待同步操作在同一提交中。
const { clone, failure } = require('./operations');
function createVault(platform) {
  const fs = platform.getFileSystemManager();
  const root = platform.env.USER_DATA_PATH + '/life-v2';
  let cachedScope, cachedPath, cachedText;
  try { fs.mkdirSync(root, true); } catch (e) {}
  const pointerKey = (scope) => 'life.v2.' + scope;
  function read(scope) {
    const pointer = platform.getStorageSync(pointerKey(scope));
    if (!pointer) return null;
    try {
      if (cachedScope !== scope || cachedPath !== pointer.path) {
        cachedText = fs.readFileSync(pointer.path, 'utf8');
        cachedPath = pointer.path;
        cachedScope = scope;
      }
      return JSON.parse(cachedText);
    } catch (e) {
      failure('STORAGE_READ', '本机资料文件不可用，请勿清除数据，可联网恢复已同步资料');
    }
  }
  function write(scope, data) {
    const key = pointerKey(scope),
      path = root + '/' + scope + '-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.json';
    const old = platform.getStorageSync(key);
    const text = JSON.stringify(data);
    try {
      fs.writeFileSync(path, text, 'utf8');
      platform.setStorageSync(key, { path });
    } catch (e) {
      try { fs.unlinkSync(path); } catch (ignored) {}
      failure('STORAGE_WRITE', '本机保存失败，内容尚未保存；请释放空间后重试');
    }
    cachedScope = scope;
    cachedPath = path;
    cachedText = text;
    if (old && old.path !== path) {
      try { fs.unlinkSync(old.path); } catch (ignored) {}
    }
    return clone(data);
  }
  return {
    read,
    write,
    setActiveScope(scope) {
      if (scope !== cachedScope) cachedScope = cachedPath = cachedText = null;
    }
  };
}
module.exports = { createVault };
