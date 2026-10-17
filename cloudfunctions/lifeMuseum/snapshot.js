const { initial } = require('./shared/services/repository');
const { applyOperation, clone, failure } = require('./shared/services/operations');
const { validateEvent } = require('./shared/utils/events');
const { TOPICS, MAX_MESSAGES, MAX_VOICE_SOURCES, userText } = require('./shared/services/guidance');
function validateSnapshot(input, personId) {
  const bad = () => failure('INVALID_SNAPSHOT', '旧资料结构或来源不完整，原本机资料仍保留，请先导出后联系开发者');
  if (!input || input.schemaVersion !== 1 || !input.person || !['records', 'batches', 'events'].every(k => Array.isArray(input[k]))) bad();
  const state = clone(input);
  const person = applyOperation(initial(), { id: 'validate_person', method: 'savePerson', args: [state.person] }).state.person;
  state.person = { ...state.person, ...person, id: personId };
  function unique(items) { const map = new Map(); for (const x of items) { if (!x || typeof x.id !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(x.id) || map.has(x.id)) bad(); map.set(x.id, x); } return map; }
  const records = unique(state.records), batches = unique(state.batches); unique(state.events);
  function validateSources(ids, parentId) {
    if (!Array.isArray(ids) || ids.length > MAX_VOICE_SOURCES || new Set(ids).size !== ids.length) bad();
    for (const id of ids) { const r = records.get(id); if (!r || r.sourceType !== 'voice' || !r.audioPath || !r.originalTranscript || !r.guidanceParent || r.guidanceParent.recordId !== parentId) bad(); }
  }
  for (const r of records.values()) {
    if (!['text', 'voice'].includes(r.sourceType) || typeof r.currentText !== 'string' || r.currentText.length > 10000 || typeof r.title !== 'string' || r.title.length > 100 || !Number.isSafeInteger(r.inputVersion) || r.inputVersion < 1) bad();
    for (const key of ['originalText', 'originalTranscript']) if (r[key] !== null && (typeof r[key] !== 'string' || r[key].length > 10000)) bad();
    if (r.guidanceParent) {
      const link = r.guidanceParent, parent = records.get(link.recordId);
      if (r.sourceType !== 'voice' || !parent || !parent.guidance || !Number.isSafeInteger(link.version) || link.version < 1 || link.version > parent.guidance.version) bad();
    }
    if (r.guidance) {
      const g = r.guidance;
      if (r.sourceType !== 'text' || !TOPICS.some(t => t.id === g.topic) || !Number.isSafeInteger(g.version) || g.version < 1 || typeof g.smart !== 'boolean' || typeof g.draft !== 'string' || g.draft.length > 10000 || !Array.isArray(g.messages) || !g.messages.length || g.messages.length > MAX_MESSAGES) bad();
      unique(g.messages);
      if (g.draftSourceRecordIds !== undefined) validateSources(g.draftSourceRecordIds, r.id);
      for (const message of g.messages) {
        if (!['user', 'assistant'].includes(message.role) || typeof message.content !== 'string' || !message.content.trim() || message.content.length > (message.role === 'assistant' ? 240 : 10000)) bad();
        if (message.role === 'assistant' && !['basic', 'ai'].includes(message.kind)) bad();
        if (message.sourceRecordId && (message.role !== 'user' || !records.has(message.sourceRecordId) || records.get(message.sourceRecordId).sourceType !== 'voice')) bad();
        if (message.sourceRecordIds !== undefined) { if (message.role !== 'user' || message.sourceRecordId) bad(); validateSources(message.sourceRecordIds, r.id); }
      }
      if (userText(g.messages) !== r.currentText) bad();
    }
    r.personId = personId;
  }
  for (const b of batches.values()) {
    if (!records.has(b.recordId) || typeof b.inputTextSnapshot !== 'string' || b.inputTextSnapshot.length > 10000 || !Number.isSafeInteger(b.inputVersion) || !Array.isArray(b.candidates) || b.candidates.length > 30) bad();
    unique(b.candidates);
  }
  for (const e of state.events) {
    const b = batches.get(e.batchId);
    if (!b || !records.has(e.recordId) || b.recordId !== e.recordId || !b.candidates.some(c => c.id === e.candidateId) || !['confirmed', 'withdrawn'].includes(e.status)) bad();
    validateEvent(e, b.inputTextSnapshot); e.personId = personId;
  }
  if (state.events.filter(e => e.status === 'confirmed').length > 100) failure('NODE_LIMIT', '旧档案超过每人 100 个有效节点，请先整理后迁移');
  if (state.museum) state.museum.personId = personId;
  if (state.events.some(e => !state.museum || e.museumId !== state.museum.id)) bad();
  return state;
}
module.exports = { validateSnapshot };
