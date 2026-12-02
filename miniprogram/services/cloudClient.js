const config = require('../config');
function error(code, message) { const e = new Error(message); e.code = code; return e; }
let initialized = false;
let expectedUser = null;
let authChanged = () => {};
function init() {
  if (!initialized) { wx.cloud.init({ env: config.CLOUD_ENV_ID, traceUser: false }); initialized = true; }
}
async function call(action, data = {}) {
  init();
  let response;
  try { response = await wx.cloud.callFunction({ name: config.CLOUD_FUNCTION, data: Object.assign({}, data, { action, expectedUser: action === 'login' ? null : expectedUser }) }); }
  catch (e) { throw error('CLOUD_NETWORK', '云服务连接失败，请检查网络后重试'); }
  const result = response.result;
  if (!result) throw error('INVALID_RESPONSE', '云服务响应异常，请重试');
  if (action !== 'login' && expectedUser && result.userId !== expectedUser) { authChanged(); throw error('AUTH_CHANGED', '微信账号已变化，请重新登录，原账号草稿仍保留'); }
  if (!result.ok && result.error && result.error.code === 'PHONE_REQUIRED' && action !== 'login') { authChanged(); throw error('LOGIN_REQUIRED', '请先完成微信手机号验证'); }
  if (!result.ok) throw error(result.error && result.error.code || 'CLOUD_ERROR', result.error && result.error.message || '云端处理失败');
  return result.data;
}
module.exports = { call, init, error, setExpectedUser(value) { expectedUser = value; }, setAuthChangedHandler(handler) { authChanged = handler; } };
