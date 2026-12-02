const { voiceSources, topicFor } = require('./guidance');
const { storyRecordIds } = require('./storyLinks');
const normalize = value => String(value || '').normalize('NFKC').toLocaleLowerCase().replace(/\s+/g, ' ').trim();
function libraryRecords(state) {
  const used = new Set(), confirmed = new Set(), batches = new Map();
  state.events.filter(e => e.status === 'confirmed').forEach(e => storyRecordIds(e).forEach(id => confirmed.add(id)));
  state.records.forEach(r => { if (r.guidance) { r.guidance.messages.forEach(m => voiceSources(m).forEach(id => used.add(id))); (r.guidance.draftSourceRecordIds || []).forEach(id => used.add(id)); } });
  state.batches.forEach(b => batches.set(b.recordId, b));
  return state.records.filter(r => {
    if (r.guidanceParent && used.has(r.id) && !confirmed.has(r.id)) return false;
    return !!(!r.guidance && r.title.trim() || r.currentText.trim() || r.originalText || r.originalTranscript || r.audioPath || r.photos && r.photos.length || r.guidance && r.guidance.draft.trim());
  }).sort((a, b) => b.updatedAt - a.updatedAt).map(r => {
    const batch = batches.get(r.id), draft = r.guidance && r.guidance.draft.trim(), done = confirmed.has(r.id);
    const validBatch = batch && batch.inputVersion === r.inputVersion && batch.inputTextSnapshot === r.currentText;
    const title = r.title || validBatch && batch.candidates[0] && batch.candidates[0].title || (r.guidance ? topicFor(r.guidance.topic).label + '的讲述' : r.sourceType === 'voice' ? '一段原声记忆' : '一段往事');
    const snippet = draft || r.currentText || (r.photos && r.photos.length ? '已添加 ' + r.photos.length + ' 张照片' : r.audioPath ? '原声已保留，可以回听或继续转成文字。' : '当前正文已清空，原文仍保留。');
    const date = new Date(r.updatedAt);
    return { id: r.id, title, snippet: snippet.replace(/\s+/g, ' ').slice(0, 100), bucket: done && !draft ? 'done' : 'pending',
      kind: r.correction ? '修改' : r.guidance ? '聊天' : r.sourceType === 'voice' ? '语音' : '文字',
      statusLabel: draft ? '有未发送的文字' : done ? '已入馆' : validBatch && !batch.confirmedAt ? '待核对' : r.audioPath && r.originalTranscript === null ? '待转成文字' : '待整理',
      dateLabel: date.getFullYear() + '.' + (date.getMonth() + 1) + '.' + date.getDate(),
      openLabel: r.correction ? (r.correction.appliedAt ? '查看修改' : '继续修改') : r.guidance && (!done || draft) ? '继续讲述' : r.guidanceParent && !used.has(r.id) ? '继续转写' : '查看记录',
      url: r.correction ? (r.correction.appliedAt ? '/pages/record-detail/index?id=' : '/pages/revise/index?id=') + r.id : r.guidanceParent && state.records.some(p => p.id === r.guidanceParent.recordId && p.correction) ? '/pages/revise/index?id=' + r.guidanceParent.recordId + '&source=' + r.id : r.guidance && (!done || draft) ? '/pages/life/index?id=' + r.id : r.guidanceParent && !used.has(r.id) ? '/pages/life/index?id=' + r.guidanceParent.recordId + '&source=' + r.id : '/pages/record-detail/index?id=' + r.id,
      search: normalize([title, r.currentText, draft, r.originalText, r.originalTranscript].join(' ')) };
  });
}
function queryRecords(items, query, filter, limit = 20) {
  const words = normalize(query).split(' ').filter(Boolean);
  const matched = items.filter(r => (filter === 'all' || r.bucket === filter) && words.every(word => r.search.includes(word)));
  return { records: matched.slice(0, limit).map(({ search, ...view }) => view), resultCount: matched.length, hasMore: matched.length > limit };
}
module.exports = { libraryRecords, queryRecords };
