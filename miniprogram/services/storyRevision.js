const { validateEvent } = require('../utils/events');
const FIELDS = ['title', 'summary', 'time', 'location', 'type', 'people'];
const clone = value => JSON.parse(JSON.stringify(value));
function editableFields(value) { const result = {}; FIELDS.forEach(key => { result[key] = clone(value[key]); }); return result; }
function revisionTarget(state, link) {
  const event = state.events.find(e => e.id === link.eventId && e.status === 'confirmed');
  const part = event && (link.supplementId ? (event.supplements || []).find(p => p.id === link.supplementId) : event);
  if (!part) { const e = new Error('故事或补充已撤回，请重新选择'); e.code = 'NOT_FOUND'; throw e; }
  return { event, part };
}
function validateRevision(fields, part, input) {
  if (!fields || Object.keys(fields).some(key => !FIELDS.includes(key)) || FIELDS.some(key => fields[key] === undefined)) throw Object.assign(new Error('修改内容格式不正确'), { code: 'VALIDATION_ERROR' });
  validateEvent({ ...part, ...fields }, input);
  const result = editableFields(fields); result.people = result.people.map(p => p.trim()).filter(Boolean); return result;
}
module.exports = { FIELDS, editableFields, revisionTarget, validateRevision };
