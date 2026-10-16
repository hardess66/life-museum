// 正式工程使用微信云开发；API_BASE_URL 仅供本机 HTTP 调试。这里不放 API Key。
module.exports = {
  CLOUD_ENV_ID: 'cloud1-d3gavh6hq88c38522', // 微信云开发环境 ID，不是密钥。部署 lifeMuseum 后可登录。
  CLOUD_FUNCTION: 'lifeMuseum',
  AI_TRANSPORT: 'cloud', // 正式版使用已鉴权的云函数；http 仅供本机协议调试。
  API_BASE_URL: 'http://127.0.0.1:3000', REQUEST_TIMEOUT: 110000
};
