// 删除记录及其子录音，解除其他记录中的原声引用。
function removeRecords(state, recordIds) {
  const ids = new Set(recordIds);
  for (const r of state.records) if (r.guidanceParent && ids.has(r.guidanceParent.recordId)) ids.add(r.id);
  state.records = state.records.filter(r => !ids.has(r.id));
  state.batches = state.batches.filter(b => !ids.has(b.recordId));
  state.events = state.events.filter(e => !ids.has(e.recordId));
  for (const e of state.events) if (e.supplements) {
    const kept = e.supplements.filter(part => !ids.has(part.recordId));
    if (kept.length !== e.supplements.length) { e.supplements = kept; e.revision = (e.revision || 0) + 1; e.followupRevision = (e.followupRevision || 0) + 1; }
  }
  for (const e of state.events) if (ids.has(e.nextQuestionRecordId)) { delete e.nextQuestionRecordId; e.nextQuestion = ''; }
  const cleanCorrections = e => { if (e.corrections) e.corrections = e.corrections.filter(c => !ids.has(c.recordId) && (!c.supplementId || (e.supplements || []).some(p => p.id === c.supplementId))); };
  state.events.forEach(cleanCorrections);
  for (const b of state.batches) for (const c of b.candidates) {
    if (c.supplements) c.supplements = c.supplements.filter(part => !ids.has(part.recordId));
    cleanCorrections(c);
    if (ids.has(c.nextQuestionRecordId)) { delete c.nextQuestionRecordId; c.nextQuestion = ''; }
  }
  for (const r of state.records) if (r.targetEventId && !state.events.some(e => e.id === r.targetEventId)) delete r.targetEventId;
  for (const r of state.records) if (r.correction && !state.events.some(e => e.id === r.correction.eventId && (!r.correction.supplementId || (e.supplements || []).some(p => p.id === r.correction.supplementId)))) delete r.correction;
  for (const b of state.batches) if (b.restoreEventId && !state.events.some(e => e.id === b.restoreEventId)) delete b.restoreEventId;
  for (const r of state.records) if (r.guidance) {
    const g = r.guidance;
    if (g.draftSourceRecordIds) g.draftSourceRecordIds = g.draftSourceRecordIds.filter(id => !ids.has(id));
    for (const message of g.messages) {
      if (ids.has(message.sourceRecordId)) delete message.sourceRecordId;
      if (message.sourceRecordIds) message.sourceRecordIds = message.sourceRecordIds.filter(id => !ids.has(id));
    }
  }
  return state;
}
module.exports = { removeRecords };
