const TOPICS = [
  { id: 'everyday', label: '一件小事', opening: '今天想记录些什么？' },
  { id: 'school', label: '学生时代', opening: '说起学生时代，你最先想起哪件事？' },
  { id: 'family', label: '家人朋友', opening: '今天想讲哪位家人或朋友的故事？' },
  { id: 'thoughts', label: '最近的感悟', opening: '最近有什么想法，是你想记下来的吗？' }
];
const MAX_MESSAGES = 80;
const MAX_VOICE_SOURCES = 10;
function voiceSources(message) { return message.sourceRecordIds || (message.sourceRecordId ? [message.sourceRecordId] : []); }
function topicFor(id) { return TOPICS.find(t => t.id === id) || TOPICS[0]; }
function userText(messages) { return messages.filter(m => m.role === 'user' && m.kind !== 'cardCommand').map(m => m.content).join('\n\n'); }
const interviewStages = ['time_place', 'event_people_relation', 'feeling', 'supplement_confirm'];
function nextInterview(record) {
  const g = record.guidance, stage = g.stage || 'time_place';
  const answers = g.messages.filter(m => m.role === 'user' && !m.kind);
  const latest = answers.length ? answers[answers.length - 1].content : '';
  const text = answers.map(m => m.content).join('。');
  const unsure = /记不清|记不得|不记得|忘了|说不准|不想说|想不起来|记不起来|想不起|不太清楚/.test(latest);
  const lastPrompt = g.messages.filter(m => m.role === 'assistant').slice(-1)[0];
  const question = lastPrompt ? lastPrompt.content : '';
  const time = /年|月|岁|时候|小时候|年代|那天|春天|夏天|秋天|冬天|春节|昨天|今天|那会儿|毕业时/.test(text);
  const place = /(?:在|去了|回到|搬到|来到)[^，。！？]{1,20}|学校|老家|村|镇|县|市|车站|厂|北京|上海|家里|医院/.test(text) ||
    (question === '那是在什么地方？' && latest.length > 0);
  if (stage === 'time_place' && !unsure && !(time && place))
    return { stage, question: time ? '那是在什么地方？' : place ? '还记得大概是哪一年，或那时您多大吗？' : '您记得这件事大概是什么时候、在哪里发生的吗？' };
  if (stage === 'time_place' || stage === 'event_people_relation') {
    const people = /我俩|自己|独自|家人|父|母|爸|妈|奶奶|爷爷|外婆|外公|老伴|妻|丈夫|孩子|儿子|女儿|兄|弟|姐|妹|朋友|友|老师|同事|同学|师傅|爱人|亲戚|和.{1,8}一起/.test(text);
    const event = /毕业|结婚|搬|生下|出生|报到|工作|建|送|迎|进厂|出发|回来|团聚|参加|见面|重逢|帮|学会|一起.{1,10}[了过]|去了|相识|坐车|开学|考上|领证|上学|演出|手术|买房|修房|庆祝|拍照|照相|接生/.test(text + '。');
    if ((!people || !event) && !(stage === 'event_people_relation' && (unsure || (g.followups || 0) >= 2)))
      return { stage: 'event_people_relation', question: !event && !people ? '那天具体发生了什么？还有谁在场，和您是什么关系？' : !event ? '您和他们当时经历了什么事？' : '当时还有谁在场？您和他们是什么关系？' };
    return { stage: 'feeling', question: '现在回想起这件事，您心里是什么滋味？' };
  }
  return { stage: 'supplement_confirm', question: '还有没有要补充的？' };
}
function isPauseRequest(text) { return /^(先不聊了|先不说了|先讲到这(?:里)?|今天(?:就|先)?聊到这(?:里)?|今天(?:就|先)?讲到这(?:里)?|先存下来|先保存)[。！!\s]*$/.test(text.trim()); }
function isFinishRequest(text) {
  return /^(?:好的?[,，、\s]*)?(?:我的)?(?:这个|这段)?(?:故事|回忆|事情|往事)?(?:已经)?(?:说完|讲完|聊完|写完)了?(?:吧|啦|哦|呀)?[。！!\s]*$|^(?:就这些|就这么多|没了|没有了|没有别的了|不用追问了|别问了|先归档|直接归档|归档吧|可以归档了|可以结束了|结束吧|就到这归档)了?(?:吧|啦)?[。！!\s]*$/.test(String(text || '').trim());
}
function hasTimeCue(record) {
  const g = record && record.guidance;
  const answers = g ? g.messages.filter(m => m.role === 'user' && !m.kind).map(m => m.content).join('。') : String(record && record.currentText || '');
  return /\d{2,4}\s*年|年代|岁|小时候|春天|夏天|秋天|冬天|春节|昨天|今天|去年|今年|毕业时|记不清|记不得|忘了/.test(answers);
}
module.exports = { TOPICS, MAX_MESSAGES, MAX_VOICE_SOURCES, voiceSources, topicFor, userText, nextInterview, interviewStages, isPauseRequest, isFinishRequest, hasTimeCue };
