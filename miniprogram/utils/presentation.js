// Only send what a card displays across the mini-program rendering bridge.
const { updateView } = require('./view');
function previewEvents(events) { return events.map(e => ({ id:e.id, title:e.title, summary:e.summary.slice(0,180), timeLabel:e.timeLabel, type:e.type, isExample:!!e.isExample })); }
function hasStory(r) { return !!((r.currentText || '').trim() || r.audioPath || (!r.guidance && (r.title || '').trim()) || r.originalText || (r.guidance && r.guidance.draft.trim())); }
function latestDraft(state) {
  const r = state.records.filter(r => hasStory(r) && !r.guidanceParent && (r.status !== 'organized' || (r.guidance && r.guidance.draft.trim()))).sort((a,b) => b.updatedAt-a.updatedAt)[0];
  return r ? { id:r.id, sourceType:r.sourceType, title:((r.guidance && r.guidance.draft.trim()) || r.title || (r.currentText || '').slice(0,32) || '一段还没整理的原声').slice(0,60), snippet:((r.guidance && r.guidance.draft) || r.currentText).slice(0,120) } : null;
}
module.exports = { previewEvents, latestDraft, hasStory, updateView };
