const config = require('../config');
function error(code, message) { const e = new Error(message); e.code = code; return e; }
let initialized = false;
let expectedUser = null;
let authChanged = () => {};
function init() {
  if (!config.CLOUD_ENV_ID) throw error('CLOUD_NOT_CONFIGURED', '尚未设置云开发环境，请按部署说明填写 miniprogram/config.js 的 CLOUD_ENV_ID');
  if (!wx.cloud) throw error('CLOUD_UNAVAILABLE', '当前微信版本不支持云开发，请更新微信');
  if (!initialized) { wx.cloud.init({ env: config.CLOUD_ENV_ID, traceUser: false }); initialized = true; }
}
async function call(action, data = {}) {
  init();
  let response;
  try { response = await wx.cloud.callFunction({ name: config.CLOUD_FUNCTION, data: Object.assign({}, data, { action, expectedUser: action === 'login' ? null : expectedUser }) }); }
  catch (e) {
    const message = e.errMsg || e.message || '';
    if (/Env Not Exists|INVALID_ENV/.test(message)) throw error('CLOUD_ENV_INVALID', '云环境不存在或未关联此小程序，请填写完整环境 ID，不能只填环境名称');
    if (/FUNCTION_NOT_FOUND|FunctionName parameter could not be found/.test(message)) throw error('CLOUD_FUNCTION_MISSING', '当前云环境尚未部署 lifeMuseum，请按部署说明上传云函数后再登录；本机待同步内容仍保留');
    throw error('CLOUD_NETWORK', '云服务连接失败，请检查网络、环境 ID 和云函数部署；本机待同步内容仍保留');
  }
  const result = response.result;
  if (!result || typeof result.ok !== 'boolean') throw error('INVALID_RESPONSE', '云函数响应异常，请确认部署的是最新 lifeMuseum');
  if (action !== 'login' && expectedUser && result.userId !== expectedUser) { authChanged(); throw error('AUTH_CHANGED', '微信账号已变化，请重新登录，原账号草稿仍保留'); }
  if (!result.ok) throw error(result.error && result.error.code || 'CLOUD_ERROR', result.error && result.error.message || '云端处理失败');
  return result.data;
}
module.exports = { call, init, error, setExpectedUser(value) { expectedUser = value; }, setAuthChangedHandler(handler) { authChanged = handler; } };
