const { createRepository, initial } = require('./repository');
const clone = x => JSON.parse(JSON.stringify(x));
const METHODS = ['savePerson', 'createRecord', 'createGuidedRecord', 'saveGuidedDraft', 'setGuidedSmart', 'setInterviewStage', 'removeStoryPhoto', 'appendGuidedAnswer', 'appendGuidedQuestion', 'saveNextQuestion', 'setStoryQuestion', 'saveRecord', 'attachAudio', 'attachPhoto', 'attachAttachment', 'removeAttachment', 'applyTranscript', 'storeBatch', 'saveCandidates', 'confirmBatch', 'createMuseum', 'updateEvent', 'withdrawEvent'];
METHODS.push('createRevisionDraft', 'saveRevisionProposal', 'applyRevision');
function failure(code, message) { const e = new Error(message); e.code = code; throw e; }
function applyOperation(state, operation) {
  if (!operation || !/^[a-zA-Z0-9_-]{8,100}$/.test(operation.id || '') || !METHODS.includes(operation.method) || !Array.isArray(operation.args)) failure('INVALID_OPERATION', '同步操作格式不正确');
  const occurredAt = operation.occurredAt || Date.now();
  let value = clone(state || initial()), counter = 0;
  const repository = createRepository({ getStorageSync: () => value, setStorageSync: (key, next) => { value = next; } }, { now: () => occurredAt, uid: prefix => prefix + '_' + operation.id + '_' + (++counter) });
  const result = repository[operation.method](...clone(operation.args));
  return { state: clone(value), result: clone(result) };
}
module.exports = { applyOperation, METHODS, clone, failure };
