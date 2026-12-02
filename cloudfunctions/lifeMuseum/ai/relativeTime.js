const DAY = 86400000;
function dateAt(timestamp) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null;
  const date = new Date(timestamp + 8 * 3600000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}
function timeContext(record) {
  const referenceDate = dateAt(record.timeReferenceAt || record.createdAt);
  const segments = record.guidance ? record.guidance.messages.filter(m => m.role === 'user').map(m => ({ text: m.content, date: dateAt(m.recordedAt || record.timeReferenceAt || record.createdAt) })) : [{ text: record.currentText, date: referenceDate }];
  return { timeZone: 'Asia/Shanghai', referenceDate, segments };
}
function number(text) {
  if (/^\d+$/.test(text)) return Number(text);
  const digits = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (text === '十') return 10;
  if (text.includes('十')) { const [a, b] = text.split('十'); return (a ? digits[a] : 1) * 10 + (b ? digits[b] : 0); }
  return digits[text];
}
function resolve(raw, date) {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const base = new Date(date + 'T00:00:00Z');
  if (Number.isNaN(base.getTime())) return null;
  const term = String(raw || '').trim().replace(/(?:的)?(?:早上|上午|中午|下午|晚上|凌晨|早晨|夜里)$/, '');
  let precision, target;
  const days = { 今天: 0, 今日: 0, 昨天: -1, 昨日: -1, 前天: -2, 大前天: -3, 明天: 1, 后天: 2, 大后天: 3 };
  const years = { 今年: 0, 去年: -1, 前年: -2, 明年: 1, 后年: 2 };
  const months = { 这个月: 0, 本月: 0, 上个月: -1, 上月: -1, 下个月: 1, 下月: 1 };
  const match = term.match(/^([一二两三四五六七八九十\d]+)(天|周|星期|个?月|年)(前|后)$/);
  const weekday = term.match(/^(上上|下下|上|下|本|这)(?:周|星期|礼拜)([一二三四五六日天1-7])$/);
  if (Object.prototype.hasOwnProperty.call(days, term)) { target = new Date(+base + days[term] * DAY); precision = 'day'; }
  else if (Object.prototype.hasOwnProperty.call(years, term)) { target = new Date(Date.UTC(base.getUTCFullYear() + years[term], 0, 1)); precision = 'year'; }
  else if (Object.prototype.hasOwnProperty.call(months, term)) { target = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + months[term], 1)); precision = 'month'; }
  else if (weekday) {
    const offset = { 上上: -2, 上: -1, 本: 0, 这: 0, 下: 1, 下下: 2 }[weekday[1]];
    const day = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 }[weekday[2]] || Number(weekday[2]);
    target = new Date(+base + (offset * 7 + day - (base.getUTCDay() || 7)) * DAY); precision = 'day';
  } else if (match) {
    const count = number(match[1]) * (match[3] === '前' ? -1 : 1);
    if (!Number.isFinite(count) || Math.abs(count) > 999) return null;
    if (match[2] === '年') { target = new Date(Date.UTC(base.getUTCFullYear() + count, 0, 1)); precision = 'year'; }
    else if (match[2].includes('月')) { target = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + count, 1)); precision = 'month'; }
    else { target = new Date(+base + count * (match[2] === '天' ? 1 : 7) * DAY); precision = 'day'; }
  } else return null;
  return { raw, precision, approximate: false, startYear: target.getUTCFullYear(), endYear: null, month: precision === 'year' ? null : target.getUTCMonth() + 1, day: precision === 'day' ? target.getUTCDate() : null };
}
function normalizeRelativeEvents(events, context) {
  if (!context) return events;
  return events.map(event => {
    const raw = event.time.raw;
    const relative = resolve(raw, '2026-01-01');
    const vague = /^(?:上上|下下|上|下|这|本)(?:周|星期|礼拜)$|^(?:最近|近日|前阵子|那天|当时|那年|那时候|小时候)$/.test(raw);
    if (!relative && !vague) return event;
    const matching = context.segments.filter(s => s.text.includes(event.evidenceQuote));
    const dates = [...new Set(matching.map(s => s.date))];
    // 跨天重复讲述或历史转述不能用今天强行补齐。
    const ambiguous = dates.length !== 1 || !dates[0] || /(?:那年|那时候|当时|\d{4}年)/.test(event.evidenceQuote);
    const resolved = !vague && !ambiguous && event.evidenceQuote.includes(raw) && resolve(raw, dates[0]);
    if (resolved) return { ...event, time: resolved };
    return { ...event, time: { raw, precision: 'unknown', approximate: true, startYear: null, endYear: null, month: null, day: null }, issues: [...new Set([...event.issues, '具体日期待核对'])].slice(0, 30) };
  });
}
module.exports = { dateAt, timeContext, resolve, normalizeRelativeEvents };
