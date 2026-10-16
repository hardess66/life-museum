function recordPermissionError(error, fallback) {
  const message = String(error && (error.errMsg || error.message) || '');
  let code = 'RECORD_AUTH_FAILED', text = fallback || '录音授权未完成，请稍后重试';
  if (Number(error && error.errno) === 112 || /api scope is not declared|appid privacy api banned/i.test(message)) {
    code = 'RECORD_PRIVACY_UNDECLARED';
    text = '录音功能尚未完成隐私声明，请管理员在微信公众平台的“用户隐私保护指引”中声明麦克风用途并生效后重试';
  } else if (/privacy permission is not authorized|privacy.*(?:deny|denied|cancel)/i.test(message)) {
    code = 'RECORD_PRIVACY_DENIED'; text = '尚未同意隐私保护指引，请阅读并同意后再开始录音';
  } else if (/auth deny|auth denied|user deny|user denied/i.test(message)) {
    code = 'RECORD_AUTH_DENIED'; text = '麦克风授权已拒绝，请点击“打开麦克风设置”允许录音，或继续使用文字记录';
  }
  return Object.assign(new Error(text), { code });
}
module.exports = { recordPermissionError };
