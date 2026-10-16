const config = require('../config');
function apiError(code, message) { const e = new Error(message); e.code = code; return e; }
function parseResponse(res) {
  let payload = res.data;
  if (typeof payload === 'string') { try { payload = JSON.parse(payload); } catch (e) { throw apiError('INVALID_RESPONSE', '服务响应格式错误，请检查后端地址'); } }
  if (!payload || typeof payload.ok !== 'boolean') throw apiError('INVALID_RESPONSE', '服务响应不完整，请检查后端地址');
  if (res.statusCode < 200 || res.statusCode >= 300 || !payload.ok) throw apiError(payload.error && payload.error.code || 'HTTP_ERROR', payload.error && payload.error.message || '服务暂不可用，请重试');
  if (!payload.data) throw apiError('INVALID_RESPONSE', '服务没有返回有效结果');
  return payload.data;
}
function call(path, data, audioPath) {
  let task;
  const promise = new Promise((resolve, reject) => {
    const options = { url: config.API_BASE_URL.replace(/\/$/, '') + path, timeout: config.REQUEST_TIMEOUT,
      success(res) { try { resolve(parseResponse(res)); } catch (e) { reject(e); } },
      fail(e) { reject(apiError('NETWORK_ERROR', /abort/.test(e.errMsg || '') ? '请求已取消，记录仍保留' : '连接失败或超时，请检查网络与服务地址后重试')); }
    };
    task = audioPath ? wx.uploadFile(Object.assign(options, { filePath: audioPath, name: 'file' })) : wx.request(Object.assign(options, { method: data ? 'POST' : 'GET', data, header: { 'content-type': 'application/json' } }));
  });
  promise.abort = () => { if (task) task.abort(); };
  return promise;
}
function cloudRequest(action, data) {
  let aborted = false;
  const request = (async () => {
    const account = require('./account'), repository = account.getRepository();
    await repository.sync();
    if (aborted) throw apiError('ABORTED', '请求已取消，记录仍保留');
    const payload = Object.assign({}, data, { personId: repository.context.personId });
    if (action === 'transcribe') {
      const record = repository.read().records.find(x => x.id === data.recordId);
      if (!record || !record.audioAssetId) throw apiError('AUDIO_NOT_SYNCED', '原声尚未同步，请先完成同步再转写');
      payload.assetId = record.audioAssetId;
    }
    const result = await require('./cloudClient').call(action, payload);
    if (aborted) throw apiError('ABORTED', '请求已取消，记录仍保留');
    return result;
  })();
  request.abort = () => { aborted = true; }; return request;
}
module.exports = {
  parseResponse,
  health: () => config.AI_TRANSPORT === 'cloud' ? require('./cloudClient').call('health') : call('/health'),
  transcribe: (path, recordId) => config.AI_TRANSPORT === 'cloud' ? cloudRequest('transcribe', { recordId }) : call('/api/transcribe', null, path),
  guide: data => config.AI_TRANSPORT === 'cloud' ? cloudRequest('guide', { recordId: data.recordId, guidanceVersion: data.guidanceVersion }) : call('/api/guide', { person: data.person, topic: data.topic, messages: data.messages, guidanceVersion: data.guidanceVersion }),
  extract: data => config.AI_TRANSPORT === 'cloud' ? cloudRequest('extract', data) : call('/api/extract-events', { text: data.text, person: data.person, inputVersion: data.inputVersion })
};
