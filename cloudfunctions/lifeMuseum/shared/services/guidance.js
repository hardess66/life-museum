const TOPICS = [
  { id: 'everyday', label: '一件小事', opening: '最近有没有一件小事，你想把它留下来？', questions: ['那件事是怎么开始的？', '当时有没有一个让你记得很清楚的细节？', '现在回想起来，你最想留下什么？'] },
  { id: 'school', label: '学生时代', opening: '说起学生时代，你最先想起哪件事？', questions: ['那时和你一起的人，你还记得谁？', '有没有一个场景，你到现在还记得？', '后来这件事对你有什么影响？'] },
  { id: 'family', label: '家人朋友', opening: '今天想讲哪位家人或朋友的故事？', questions: ['你们之间，有哪件事让你一直记得？', '那次具体发生了什么？', '还有什么关于这个人的细节，你想留下来？'] },
  { id: 'thoughts', label: '最近的感悟', opening: '最近有什么想法，是你想记下来的吗？', questions: ['是什么让你有了这个想法？', '有没有一件具体的事情，让你想到这些？', '你想给以后的自己留下一句话吗？'] }
];
const MAX_MESSAGES = 80;
const MAX_VOICE_SOURCES = 10;
function voiceSources(message) { return message.sourceRecordIds || (message.sourceRecordId ? [message.sourceRecordId] : []); }
function topicFor(id) { return TOPICS.find(t => t.id === id) || TOPICS[0]; }
function userText(messages) { return messages.filter(m => m.role === 'user').map(m => m.content).join('\n\n'); }
function nextQuestion(record) {
  const topic = topicFor(record.guidance.topic), asked = record.guidance.messages.filter(m => m.role === 'assistant').map(m => m.content);
  return topic.questions.find(q => !asked.includes(q)) || ['还有哪些细节，是刚才没来得及讲的？', '你希望以后读到这段故事的人，记住什么？'].find(q => !asked.includes(q)) || '';
}
function latestGuided(records) {
  return records.filter(r => r.guidance && (r.guidance.draft.trim() || (r.status !== 'organized' && r.currentText.trim())))
    .sort((a, b) => b.updatedAt - a.updatedAt)[0] || null;
}
function isPauseRequest(text) { return /^(先不聊了|先不说了|先讲到这(?:里)?|今天(?:就|先)?聊到这(?:里)?|今天(?:就|先)?讲到这(?:里)?|先存下来|先保存)[。！!\s]*$/.test(text.trim()); }
module.exports = { TOPICS, MAX_MESSAGES, MAX_VOICE_SOURCES, voiceSources, topicFor, userText, nextQuestion, latestGuided, isPauseRequest };
