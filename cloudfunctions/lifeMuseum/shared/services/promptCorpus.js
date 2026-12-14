// This source is copied into the deployable cloud function by scripts/build-cloud.js.
// Format: [id, category, text, openingQuestionHint, minAge = 0, maxAge = null]
const topics = [
  ['graduation', '求学', '人生中一次重要的毕业或升学时刻', '那次难忘的毕业或升学是在哪一年、哪所学校？', 0],
  ['school_days', '求学', '学生时代至今难忘的一段时光', '这段学生时代的经历发生在哪几年、什么地方？', 0],
  ['teacher', '求学', '成长路上深深影响过您的一位良师', '遇见这位老师是在什么时候、哪所学校？', 0],
  ['admission', '求学', '收到录取或重要好消息的那一天', '得知那个好消息是哪一年，您当时在哪里？', 0],
  ['childhood', '成长', '童年记忆里最无忧无虑的一段日子', '那段童年时光大概是您几岁的时候，当时生活在哪里？', 0],
  ['old_home', '成长', '记忆深处最熟悉的老家或旧居生活', '在那里生活大概是哪段岁月，具体在什么地方？', 0],
  ['reunion', '团圆', '全家人聚在一起最温暖的一次团圆', '那次难忘的团圆是哪一年，全家人是在哪里相聚的？', 0],
  ['festival', '团圆', '记忆里最热闹、最有气氛的一次过节', '那是哪一年的节日，当时是在哪里度过的？', 0],
  ['birthday_memory', '纪念', '让您至今印象深刻的一次生日', '那次难忘的生日是哪一年、在什么地方度过的？', 0],
  ['family_day', '纪念', '家里一直记在心里的一个重要日子', '那个重要的日子发生在哪一年、什么地方？', 0],
  ['move', '迁居', '一次印象深刻的搬家或换城市生活', '那次搬家或换地方生活是哪一年，去了哪里？', 0],
  ['trip', '远行', '和家人或朋友最难忘的一次远行', '那趟难忘的远行是什么时候，你们去了哪里？', 0],
  ['first_journey', '远行', '人生中第一次出远门的经历', '第一次出远门大概是哪一年，当时去了什么地方？', 0],
  ['close_friend', '友情', '与挚友并肩走过的一段难忘岁月', '和这位挚友相处的故事发生在哪段时期、什么地方？', 0],
  ['reunion_friend', '友情', '久别重逢一位老朋友时的难忘场景', '你们是在哪一年、什么地方重逢的？', 0],
  ['warm_help', '转折', '遇到难处时曾给过您温暖帮助的人', '那段经历发生在什么时候、在什么地方？', 0],
  ['elder_lesson', '传承', '长辈言传身教留给您最深的一件事', '长辈教给您这件事时大概是哪一年、在哪里？', 0],
  ['family_rules', '家风', '咱们家最看重的规矩和家风', '说起咱们家最看重的规矩或家风，最先想到的是哪句话或哪件事？', 0],
  ['old_house_memory', '家族', '老宅记忆与一家人住过的地方', '您印象最深的那处老宅或旧居在什么地方，一家人在那里住了哪几年？', 0],
  ['family_origin', '家族', '长辈口中流传的祖籍与家族来历', '家里长辈常提起的祖籍或家族迁徙故事，是从哪里说起的？', 0],
  ['life_reflection', '生平', '如果用几句话总结这些年的经历', '回望这些年走过的路，您最想写进生平小传的是哪一段经历？', 0],
  ['wish_fulfilled', '心愿', '终于实现一个多年心愿的难忘瞬间', '心愿实现的那一刻是在哪一年、什么地方？', 0],
  ['independent', '成长', '第一次离开家独立生活的那段日子', '第一次离家独立生活是哪一年，去了哪座城市或地方？', 18],
  ['decision', '转折', '人生中一次改变方向的重要决定', '做出这个重要决定是在哪一年，当时您在哪里生活？', 18],
  ['proud_moment', '成就', '凭努力完成一件大事时的难忘时刻', '完成这件事是在哪一年、什么地方？', 18],
  ['first_job', '工作', '踏入社会后的第一份工作经历', '您的第一份工作是从哪一年开始的，当时在什么地方？', 20],
  ['career_team', '工作', '工作里和伙伴并肩作战的一段经历', '那段并肩奋斗的日子大概是哪几年、在什么地方？', 26],
  ['own_home', '家庭', '组建小家或安顿下自己家的那个时刻', '安顿下自己小家是在哪一年、什么地方？', 30],
  ['new_life', '家庭', '家里迎接新生命到来时的难忘经历', '迎接新生命到来是哪一年、在什么地方？', 30],
  ['companion', '家庭', '与伴侣携手走过最难忘的一段岁月', '那段难忘的岁月大概是哪几年，当时你们生活在哪里？', 48],
  ['career_pride', '工作', '回望工作生涯最值得骄傲的一件事', '这件事发生在哪一年，当时您在哪里工作？', 50],
  ['grandchild', '家庭', '迎接晚辈或孙辈出生时的喜悦时刻', '那是哪一年的事，当时是在哪里见到孩子的？', 55],
  ['retirement', '工作', '告别工作岗位、开启退休新生活的日子', '退休是哪一年，您最后工作的地方是在哪里？', 60]
];

const corpus = topics.map(([id, category, text, openingQuestionHint, minAge = 0, maxAge = null]) => ({
  id,
  category,
  text,
  openingQuestionHint,
  minAge,
  maxAge,
  kind: 'topic'
}));

function resolveAge({ person, people = [], personId, now = Date.now() }) {
  const matched = (people || []).find(p => p && p.id === personId);
  const sources = [person, matched && matched.person, matched].filter(Boolean);
  const currentYear = Number(new Date(Number(now) + 8 * 3600000).toISOString().slice(0, 4));
  for (const src of sources) {
    const birthYear = Number(src.birthYear || String(src.birthDate || '').slice(0, 4));
    if (birthYear >= 1900 && birthYear <= currentYear) return currentYear - birthYear;
  }
  return null;
}

function topicMatchesAge(item, age) {
  const min = item.minAge || 0;
  if (age === null) return min === 0;
  if (age < min) return false;
  if (item.maxAge !== null && item.maxAge !== undefined && age > item.maxAge) return false;
  return true;
}

function adaptText(text, age) {
  if (!text || age === null || age >= 45) return text;
  return String(text).replace(/您/g, '你');
}

function resumeTitle(record) {
  const raw = String(record.guidance.theme || record.currentText || record.guidance.draft || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw || /^(你好|您好|喂|在吗|测试|哈喽)[！!。，,\s]*$/.test(raw)) {
    return (record.photos || []).length ? '照片回忆' : '未讲完的往事';
  }
  return raw.slice(0, 18);
}

function recommendations({
  records = [],
  person = null,
  people = [],
  anniversaries = [],
  comments = [],
  personId,
  now = Date.now(),
  pool = shuffled()
}) {
  const age = resolveAge({ person, people, personId, now });
  const day = new Date(Number(now) + 8 * 3600000).toISOString().slice(5, 10);
  const result = records
    .filter(r => r.guidance && !r.correction && r.status !== 'organized' &&
      (r.currentText.trim() || r.guidance.draft.trim() || (r.photos || []).length))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(r => ({ kind: 'resume', id: r.id, text: '继续上次讲述：' + resumeTitle(r) }));

  const visible = people.filter(p => p.permission !== 'none');
  for (const p of visible) {
    const profile = p.person || p;
    if (!profile.deceased && String(profile.birthDate || '').slice(5) === day) {
      const selfBirth = p.id === personId || p.isSelf;
      const label = selfBirth ? '今天是' + adaptText('您的生日', age) : '今天是' + p.name + '的生日';
      result.push({
        kind: 'date',
        id: 'birth_' + p.id,
        text: label,
        openingQuestionHint: adaptText('说起' + (selfBirth ? '生日' : p.name + '的生日') + '，您印象最深的是哪一年的情景，当时在哪里度过的？', age)
      });
    }
  }
  for (const a of anniversaries) {
    if ((!a.personId || visible.some(p => p.id === a.personId)) && String(a.date).slice(-5) === day) {
      result.push({
        kind: 'date',
        id: a.id,
        text: '今天是' + a.title,
        openingQuestionHint: adaptText('说起' + a.title + '，您最难忘的是哪一年、在什么地方度过的？', age)
      });
    }
  }
  for (const c of comments.filter(c => c.kind === 'comment' && !c.read && c.eventId && c.personId === personId)) {
    result.push({
      kind: 'comment',
      id: c.id,
      text: c.authorName + '评论了《' + c.title + '》',
      comment: c,
      openingQuestionHint: adaptText('看到这条留言，您想起了哪段往事？还记得当时是什么时候、在哪里吗？', age)
    });
  }

  const eligiblePool = pool.filter(item => topicMatchesAge(item, age));
  for (const p of eligiblePool) {
    if (result.length >= 3) break;
    result.push({
      ...p,
      text: adaptText(p.text, age),
      openingQuestionHint: adaptText(p.openingQuestionHint, age)
    });
  }
  return result.slice(0, 3);
}

function shuffled() {
  const rows = corpus.slice();
  for (let i = rows.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rows[i], rows[j]] = [rows[j], rows[i]];
  }
  return rows;
}

module.exports = { corpus, recommendations, shuffled, resolveAge, topicMatchesAge };
