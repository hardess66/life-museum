// 同一规则用于客户端操作入口和云端提交；云端作者身份来自服务端记录。
const { storyRecordIds } = require('./storyLinks');
function canContribute(state, method, args, ownRecordIds) {
  const own = new Set(ownRecordIds);
  const editable = id => {
    const record = state.records.find(r => r.id === id);
    const parentId = record && record.guidanceParent && record.guidanceParent.recordId;
    if (record && (record.correction || state.records.some(r => r.id === parentId && r.correction))) return false;
    return !!record && own.has(id) && !state.events.some(e => (storyRecordIds(e).includes(id) || storyRecordIds(e).includes(parentId)) && e.status === 'confirmed') && !state.batches.some(b => (b.recordId === id || b.recordId === parentId) && b.confirmedAt);
  };
  if (method === 'createGuidedRecord') return true;
  if (method === 'createRecord') return !args[1] || editable(args[1]);
  if (method === 'saveCandidates') {
    const batch = state.batches.find(b => b.id === args[0]);
    return !!batch && !batch.confirmedAt && editable(batch.recordId);
  }
  if (!['saveGuidedDraft', 'setGuidedSmart', 'setInterviewStage', 'appendGuidedAnswer', 'appendGuidedQuestion', 'saveNextQuestion', 'saveRecord', 'attachAudio', 'attachPhoto', 'attachAttachment', 'removeAttachment', 'applyTranscript', 'storeBatch'].includes(method)) return false;
  if (!editable(args[0])) return false;
  const sources = method === 'saveGuidedDraft' ? args[2] : method === 'appendGuidedAnswer' ? args[3] : null;
  return !sources || (Array.isArray(sources) ? sources : [sources]).every(editable);
}
function canDeleteContribution(state, recordId, ownRecordIds) {
  const own = new Set(ownRecordIds), removed = new Set([recordId]);
  for (const r of state.records) if (r.guidanceParent && removed.has(r.guidanceParent.recordId)) removed.add(r.id);
  if (!state.records.some(r => r.id === recordId)) return false;
  if (state.records.some(r => removed.has(r.id) && (!own.has(r.id) || (r.guidanceParent && state.batches.some(b => b.recordId === r.guidanceParent.recordId && b.confirmedAt))))) return false;
  if (state.events.some(e => storyRecordIds(e).some(id => removed.has(id))) || state.batches.some(b => removed.has(b.recordId) && b.confirmedAt)) return false;
  return !state.records.some(r => !removed.has(r.id) && r.guidance && [
    ...(r.guidance.draftSourceRecordIds || []),
    ...r.guidance.messages.flatMap(m => m.sourceRecordIds || (m.sourceRecordId ? [m.sourceRecordId] : []))
  ].some(id => removed.has(id)));
}
function storyEdit(method, args, state) {
  if (method === 'confirmBatch') {
    const batch = state.batches.find(b => b.id === args[0]);
    const record = batch && state.records.find(r => r.id === batch.recordId);
    return !!record && (record.targetEventId || state.events.some(e => e.recordId === record.id && e.status === 'confirmed'));
  }
  return ['updateEvent', 'removeStoryPhoto', 'createRevisionDraft', 'applyRevision', 'saveRevisionProposal'].includes(method) ||
    (method === 'attachPhoto' && !!(args[2] && args[2].eventId));
}
module.exports = { storyEdit, canContribute, canDeleteContribution };
