const { z } = require('zod');
const { PRECISIONS, validateEvent } = require('../shared/utils/events');
const { AppError } = require('./errors');
const nullableInt = z.number().int().nullable();
const Time = z.object({ raw: z.string(), precision: z.enum(PRECISIONS), approximate: z.boolean(), startYear: nullableInt, endYear: nullableInt, month: nullableInt, day: nullableInt }).strict();
const Event = z.object({ title: z.string(), time: Time, location: z.string().nullable().describe('原文明示的地点或机构；未提及则null'), type: z.string().describe('开放的短标签，如友情、日常、感悟、求学、家庭；可按材料自定义，不限于示例'), people: z.array(z.string()).describe('原文出现的人名或称谓'), summary: z.string().describe('整理原文已有的经历、场景、情绪和思考，保留这段记忆的独特之处'), evidenceQuote: z.string(), issues: z.array(z.string()).describe('需要用户核对的信息，无问题用空数组') }).strict();
const Envelope = z.object({ events: z.array(Event) }).strict();
const TimeContext = z.object({ timeZone: z.literal('Asia/Shanghai'), referenceDate: z.string().nullable(), segments: z.array(z.object({ text: z.string(), date: z.string().nullable() }).strict()) }).strict();
const ExtractInput = z.object({ timeContext: TimeContext.optional(), text: z.string().min(1).max(10000).refine(x => !!x.trim()), person: z.object({ name: z.string().trim().min(1).max(30), birthYear: z.number().int().min(1).max(9999).nullable().optional(), bio: z.string().max(300).optional() }).strict(), inputVersion: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER) }).strict();
function sourceSpan(source, quote, minimum = 4) {
  if (quote.trim() && source.includes(quote)) return quote;
  // 只容忍空白、标点和全角排版差异，最终仍保存一段逐字可追溯的原文。
  const compact = text => text.normalize('NFKC').replace(/[\s\p{P}]/gu, '');
  const needle = compact(quote); if (needle.length < minimum) return null;
  let normalized = '', offset = 0; const starts = [], ends = [];
  for (const char of source) {
    const part = compact(char);
    for (let n = 0; n < part.length; n++) { starts.push(offset); ends.push(offset + char.length); }
    normalized += part; offset += char.length;
  }
  const at = normalized.indexOf(needle);
  return at < 0 ? null : source.slice(starts[at], ends[at + needle.length - 1]);
}
function normalizeEvent(event, input) {
  const notes = [];
  event.title = event.title.trim(); event.type = event.type.trim() || '其他'; event.summary = event.summary.trim();
  event.evidenceQuote = sourceSpan(input, event.evidenceQuote) || event.evidenceQuote;
  event.location = event.location && event.location.trim() || null;
  event.people = [...new Set(event.people.map(p => sourceSpan(input, p.trim(), 1)).filter(Boolean))];
  const t = event.time;
  if (!['day', 'month'].includes(t.precision) && t.month !== null) { t.month = null; notes.push('月份未作为确定信息，请核对原始时间表达。'); }
  if (t.precision !== 'day' && t.day !== null) { t.day = null; notes.push('日期未作为确定信息，请核对原始时间表达。'); }
  if (t.precision !== 'range' && t.endYear !== null) { t.endYear = null; }
  if (['unknown', 'age'].includes(t.precision)) { t.startYear = null; t.endYear = null; t.month = null; t.day = null; }
  try {
    validateEvent({ title: '时间检查', summary: '时间检查', type: '其他', location: null, people: [], issues: [], evidenceQuote: input, time: t }, input);
  } catch (ignored) {
    event.time = { raw: t.raw.slice(0, 200), precision: 'unknown', approximate: t.approximate, startYear: null, endYear: null, month: null, day: null };
    notes.push('时间保留原始表达，具体年月日请核对后补充。');
  }
  event.issues = [...new Set([...notes, ...event.issues.map(s => s.trim()).filter(Boolean)])].slice(0, 30);
  return event;
}
function validateOutput(value, input) {
  try {
    const parsed = Envelope.parse(value);
    if (parsed.events.length > 30) throw new Error('too many events');
    const accepted = [];
    for (const event of parsed.events) {
      const originalPeople = event.people.filter(p => p.trim());
      const normalized = normalizeEvent(event, input);
      if (normalized.people.length < new Set(originalPeople).size) normalized.issues = ['部分人物称呼未能对应原文，请核对后补充。', ...normalized.issues].slice(0, 30);
      try { validateEvent(normalized, input); accepted.push(normalized); } catch (ignored) { /* 保留其他可用候选。 */ }
    }
    if (parsed.events.length && !accepted.length) throw new Error('no grounded events');
    const skipped = parsed.events.length - accepted.length;
    if (skipped) accepted[0].issues = ['有 ' + skipped + ' 条候选尚需核对，暂未纳入；可手动补充。', ...accepted[0].issues].slice(0, 30);
    return { events: accepted };
  } catch (e) { throw new AppError('INVALID_AI_OUTPUT', '这次整理未形成可核对的候选，原文已保留。可以重试，也可以手动整理这段记忆', 502); }
}
module.exports = { Envelope, ExtractInput, validateOutput };
