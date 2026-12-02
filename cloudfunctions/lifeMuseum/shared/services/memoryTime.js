const { emptyTime } = require('../utils/events');

// Only normalize explicitly written calendar values. Other expressions stay verbatim.
function parseMemoryTime(raw) {
  const time = Object.assign(emptyTime(), { raw });
  const text = raw.trim().replace(/\s+/g, '');
  const year = '(\\d{4})';
  let match = text.match(new RegExp('^(约|大约)?' + year + '年?(前后|左右)?$'));
  if (match && Number(match[2]) > 0) return Object.assign(time, { precision: 'year', startYear: Number(match[2]), approximate: !!(match[1] || match[3]) });
  match = text.match(/^(\d{4})年(\d{1,2})月(?:(\d{1,2})[日号])?$/) || text.match(/^(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2}))?$/);
  if (match) {
    const y = Number(match[1]), m = Number(match[2]), d = match[3] ? Number(match[3]) : null;
    const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (y > 0 && m >= 1 && m <= 12 && (d === null || (d > 0 && d <= days[m - 1]))) return Object.assign(time, { precision: d === null ? 'month' : 'day', startYear: y, month: m, day: d });
    return time;
  }
  match = text.match(/^(\d{4})年?(?:至|到|—|–|-|~|～)(\d{4})年?$/);
  if (match && Number(match[1]) > 0 && Number(match[2]) >= Number(match[1])) return Object.assign(time, { precision: 'range', startYear: Number(match[1]), endYear: Number(match[2]) });
  match = text.match(/^(\d{3}0)年代$/);
  if (match && Number(match[1]) > 0) return Object.assign(time, { precision: 'decade', startYear: Number(match[1]) });
  if (/^(?:大约|约)?[一二三四五六七八九十百零两\d]+岁(?:左右|时|那年)?$/.test(text)) { time.precision = 'age'; time.approximate = /大约|约|左右/.test(text); }
  return time;
}

function calendarLabel(time) {
  if (!time.startYear || ['unknown', 'age'].includes(time.precision)) return time.raw;
  let label = time.startYear + '年';
  if (time.precision === 'decade') label = time.startYear + '年代';
  if (time.precision === 'range' && time.endYear) label += '至' + time.endYear + '年';
  if (['month', 'day'].includes(time.precision) && time.month) label += time.month + '月';
  if (time.precision === 'day' && time.day) label += time.day + '日';
  return (time.approximate ? '约' : '') + label;
}
module.exports = { parseMemoryTime, calendarLabel };
