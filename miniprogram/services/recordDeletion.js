// 删除记录及其子录音，解除其他记录中的原声引用。
function removeRecords(state, recordIds) {
  const ids = new Set(recordIds);
  for (const r of state.records) if (r.guidanceParent && ids.has(r.guidanceParent.recordId)) ids.add(r.id);
  state.records = state.records.filter(r => !ids.has(r.id));
  state.batches = state.batches.filter(b => !ids.has(b.recordId));
  state.events = state.events.filter(e => !ids.has(e.recordId));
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
