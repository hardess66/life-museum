const { APIConnectionError, APIConnectionTimeoutError, APIUserAbortError } = require('openai/core/error');
class AppError extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; }
}
function normalizeError(e) {
  if (e instanceof AppError) return e;
  if (e.name === 'ZodError') return new AppError('VALIDATION_ERROR', '请求参数或模型返回结构不正确');
  if (e instanceof APIConnectionTimeoutError || e instanceof APIUserAbortError || /Timeout|Abort/.test(e.name || '')) return new AppError('AI_TIMEOUT', 'AI 服务超时，记录仍保留，请稍后重试', 504);
  if (e.status === 429) return new AppError('AI_RATE_LIMIT', 'AI 服务额度不足或请求过多，请稍后重试', 429);
  if (e.status === 401 || e.status === 403) return new AppError('AI_AUTH_ERROR', 'AI 服务凭据或模型权限不可用，请检查后端配置', 502);
  if (e instanceof APIConnectionError || e.status || /APIConnection/.test(e.name || '')) return new AppError('AI_PROVIDER_ERROR', 'AI 服务暂不可用，请检查服务配置后重试', 502);
  return new AppError('INTERNAL_ERROR', '服务暂时异常，请稍后重试', 500);
}
module.exports = { AppError, normalizeError };
