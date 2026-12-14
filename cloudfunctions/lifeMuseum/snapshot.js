const { initial } = require('./shared/services/repository');
const { applyOperation, clone, failure } = require('./shared/services/operations');
const { validateEvent } = require('./shared/utils/events');

function validateSnapshot(input, personId) {
  const bad = () => failure('INVALID_SNAPSHOT', '旧资料结构或来源不完整，原本机资料仍保留，请先导出后联系开发者');
  if (!input || input.schemaVersion !== 1 || !input.person || !['records', 'batches', 'events'].every(k => Array.isArray(input[k]))) bad();
  const state = clone(input);
  const person = applyOperation(initial(), { id: 'validate_person', method: 'savePerson', args: [state.person] }).state.person;
  state.person = { ...state.person, ...person, id: personId };
  function unique(items) {
    const map = new Map();
    for (const x of items) {
      if (!x || typeof x.id !== 'string' || map.has(x.id)) bad();
      map.set(x.id, x);
    }
    return map;
  }
  const records = unique(state.records), batches = unique(state.batches);
  unique(state.events);
  for (const r of records.values()) {
    if (!['text', 'voice'].includes(r.sourceType) || typeof r.currentText !== 'string' || r.currentText.length > 10000) bad();
    if (r.attachments !== undefined && (!Array.isArray(r.attachments) || r.attachments.length > 6)) bad();
    r.personId = personId;
  }
  for (const b of batches.values()) {
    if (!records.has(b.recordId) || typeof b.inputTextSnapshot !== 'string' || !Array.isArray(b.candidates) || b.candidates.length > 30) bad();
    unique(b.candidates);
  }
  for (const e of state.events) {
    const b = batches.get(e.batchId);
    if (!b || !records.has(e.recordId) || b.recordId !== e.recordId || !['confirmed', 'withdrawn'].includes(e.status)) bad();
    validateEvent(e, b.inputTextSnapshot);
    e.personId = personId;
  }
  if (state.events.filter(e => e.status === 'confirmed').length > 100) failure('NODE_LIMIT', '旧档案超过每人 100 个有效节点，请先整理后迁移');
  if (state.museum) state.museum.personId = personId;
  if (state.events.some(e => !state.museum || e.museumId !== state.museum.id)) bad();
  return state;
}
module.exports = { validateSnapshot };
