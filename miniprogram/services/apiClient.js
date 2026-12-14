function apiError(code, message) { const e = new Error(message); e.code = code; return e; }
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
  health: () => require('./cloudClient').call('health'),
  transcribe: (path, recordId) => cloudRequest('transcribe', { recordId }),
  guide: data => cloudRequest('guide', { recordId: data.recordId, guidanceVersion: data.guidanceVersion }),
  reviseCard: data => cloudRequest('reviseCard', data),
  revise: data => cloudRequest('revise', data),
  extract: data => cloudRequest('extract', data),
  draftBio: data => cloudRequest('draftBio', data || {})
};
