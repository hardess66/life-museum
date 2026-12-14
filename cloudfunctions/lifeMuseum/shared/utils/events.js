// 常用标签供选择；节点也接受用户或 AI 自定义的短标签。
const TYPES = ['出生', '成长', '求学', '工作', '迁居', '家庭', '成就', '转折', '其他', '友情', '情感', '日常', '旅行', '感悟', '兴趣', '健康', '纪念'];
const PRECISIONS = ['day', 'month', 'year', 'decade', 'range', 'age', 'unknown'];
const PRECISION_LABELS = ['具体日', '月份', '年份', '年代', '范围', '年龄', '时间待补充'];
function fail(message) { const e = new Error(message); e.code = 'VALIDATION_ERROR'; throw e; }
function emptyTime() { return { raw: '', precision: 'unknown', approximate: false, startYear: null, endYear: null, month: null, day: null }; }
function validateEvent(event, input) {
  if (!event || typeof event !== 'object') fail('节点格式不正确');
  ['title', 'summary', 'evidenceQuote'].forEach(k => {
    if (typeof event[k] !== 'string' || !event[k].trim()) fail('请填写标题、摘要和原文依据');
  });
  if (event.title.length > 100 || event.summary.length > 10000) fail('标题或摘要过长');
  if (typeof input !== 'string' || !input.includes(event.evidenceQuote)) fail('原文依据必须是本次记录中的连续原文');
  if (typeof event.type !== 'string' || !event.type.trim() || event.type.length > 30) fail('事件类型请填写 1–30 字');
  if (event.location !== null && (typeof event.location !== 'string' || event.location.length > 200)) fail('地点格式不正确');
  if (event.isMilestone !== undefined && typeof event.isMilestone !== 'boolean') fail('里程碑标记格式不正确');
  ['people', 'issues'].forEach(k => {
    if (!Array.isArray(event[k]) || event[k].length > 30 || event[k].some(x => typeof x !== 'string' || x.length > 300)) fail('人物或待核对信息格式不正确');
  });
  const t = event.time;
  if (!t || typeof t.raw !== 'string' || t.raw.length > 200 || !PRECISIONS.includes(t.precision) || typeof t.approximate !== 'boolean') fail('时间格式不正确');
  ['startYear', 'endYear', 'month', 'day'].forEach(k => {
    if (t[k] !== null && !Number.isInteger(t[k])) fail('已知时间请填写整数，未知请留空');
  });
  if ([t.startYear, t.endYear].some(x => x !== null && (x < 1 || x > 9999))) fail('年份须在 1–9999 之间');
  if (t.month !== null && (t.month < 1 || t.month > 12)) fail('月份须在 1–12 之间');
  if (t.day !== null && (t.day < 1 || t.day > 31)) fail('日期须在 1–31 之间');
  if (t.endYear !== null && (t.startYear === null || t.endYear < t.startYear)) fail('请检查时间范围');
  if (t.precision === 'unknown' || t.precision === 'age') {
    if ([t.startYear, t.endYear, t.month, t.day].some(x => x !== null)) fail('未知时间和年龄表达不换算年月日');
  }
  if (t.precision !== 'day' && t.day !== null) fail('没有具体日期时请清空日');
  if (!['day', 'month'].includes(t.precision) && t.month !== null) fail('没有具体月份时请清空月');
  if (t.endYear !== null && t.precision !== 'range') fail('只有原文明确的范围才填写结束年');
  if (t.precision === 'day' && (t.startYear === null || t.month === null || t.day === null)) fail('具体日需要已知的年、月、日');
  if (t.precision === 'month' && (t.startYear === null || t.month === null)) fail('月份需要已知的年、月');
  if (['year', 'decade', 'range'].includes(t.precision) && t.startYear === null) fail('请补充已知年份，或选择时间待补充');
  if (t.precision !== 'unknown' && !t.raw.trim()) fail('请保留原始时间表达');
  if (t.month !== null && t.day !== null) {
    const max = new Date(t.startYear, t.month, 0).getDate();
    if (t.day > max) fail('这个月份没有该日期');
  }
  return event;
}
function sortEvents(events) {
  return events.map((event, index) => ({ event, index })).sort((left, right) => {
    const a = left.event, b = right.event;
    const aYear = a.time.startYear, bYear = b.time.startYear;
    if (aYear === null && bYear !== null) return 1;
    if (bYear === null && aYear !== null) return -1;
    return (aYear || 0) - (bYear || 0) || (a.time.month || 0) - (b.time.month || 0) || (a.time.day || 0) - (b.time.day || 0) || left.index - right.index;
  }).map(x => x.event);
}
function formatTime(time) {
  const relative = /^(?:今|昨|前|大前|明|后|大后|本|这|上|下|[一二两三四五六七八九十\d]+(?:天|周|星期|个?月|年)[前后])/.test(time.raw || '');
  if (relative && time.startYear && ['year', 'month', 'day'].includes(time.precision)) return time.startYear + '年' + (time.month ? time.month + '月' : '') + (time.day ? time.day + '日' : '');
  return time.raw || '时间待补充';
}
function eventView(event) { return Object.assign({}, event, { timeLabel: formatTime(event.time), locationLabel: event.location || '地点待补充', precisionLabel: PRECISION_LABELS[PRECISIONS.indexOf(event.time.precision)] }); }
module.exports = { TYPES, PRECISIONS, PRECISION_LABELS, emptyTime, validateEvent, sortEvents, eventView, formatTime };
