function storyRecordIds(event) { return [event.recordId, ...(event.supplements || []).map(part => part.recordId), ...(event.corrections || []).map(part => part.recordId)]; }
function unassignedPhotoIds(state, record) {
  const assigned = new Set(state.batches.filter(b => b.recordId === record.id).flatMap(b => b.candidates.flatMap(c => c.photoIds || [])));
  return (record.photos || []).filter(p => !p.eventId).map(p => p.assetId).filter(id => !assigned.has(id));
}
function storyPhotoIds(state, event) {
  const records = new Set(storyRecordIds(event));
  const hidden = new Set(event.hiddenPhotoIds || []);
  const attached = state.records.filter(r => records.has(r.id)).flatMap(r => (r.photos || []).filter(p => p.eventId === event.id).map(p => p.assetId));
  return [...new Set([...attached, ...state.records.filter(r => records.has(r.id)).flatMap(r => unassignedPhotoIds(state, r)),
    ...(event.photoIds || []), ...(event.supplements || []).flatMap(part => part.photoIds || [])])].filter(id => !hidden.has(id));
}
function storyRevision(event) { return event.revision || 0; }
function storyContext(event) {
  return { title: event.title, time: event.time.raw, summary: [event.summary, ...(event.supplements || []).map(part => part.summary)].join('\n\n').slice(0, 4000) };
}
module.exports = { storyRecordIds, storyRevision, storyContext, unassignedPhotoIds, storyPhotoIds };
