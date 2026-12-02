function phoneAuthorizationError(detail = {}) {
  const message = String(detail.errMsg || '');
  if (Number(detail.errno) === 112 || /api scope is not declared|appid privacy api banned/i.test(message)) {
    return '手机号功能尚未完成隐私声明，请管理员更新后再试（112）';
  }
  if (/privacy permission is not authorized|privacy.*(?:deny|denied|cancel)/i.test(message)) return '请先阅读并同意隐私保护指引';
  if (/no permission|access denied|permission denied/i.test(message)) return '此小程序暂未获得手机号接口权限，请管理员检查开通状态';
  if (/user deny|user denied|auth deny|auth denied|cancel/i.test(message)) return '你已取消手机号授权，可重新点击登录';
  if (detail.encryptedData && !detail.code) return '当前微信版本不支持此登录方式，请更新微信后再试';
  return '微信手机号授权暂不可用，请稍后重试';
}
module.exports = { phoneAuthorizationError };
