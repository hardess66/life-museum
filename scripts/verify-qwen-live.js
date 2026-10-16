// 手动运行：node scripts/verify-qwen-live.js --run
// 会用 server/.env 的凭据真实调用一次千问提取接口；不会修改微信中的用户数据。
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../server/app');
const { createAdapter } = require('../server/adapters/qwen');
const { createRepository } = require('../miniprogram/services/repository');
const { groupEvents } = require('../miniprogram/utils/events');
const dotenv = require('../server/node_modules/dotenv');
const root = path.resolve(__dirname, '..');
const story = '小时候，我跟外婆住过一阵，那是很快乐的日子。\n\n1986年前后，我们从乡下搬到县城，我开始在粮站工作。\n\n1992年9月，我进入成人学校读书。\n\n2001年，我退休了。';
const copy = value => JSON.parse(JSON.stringify(value));
const safeCode = value => typeof value === 'string' && /^[A-Za-z0-9_.-]{1,100}$/.test(value) ? value : undefined;

async function main() {
  if (!process.argv.includes('--run')) { console.log('真实接口测试会调用一次千问：node scripts/verify-qwen-live.js --run'); return; }
  const env = dotenv.parse(fs.readFileSync(path.join(root, 'server/.env')));
  if (!(env.AI_API_KEY || '').trim()) throw new Error('请先在 server/.env 填写百炼 AI_API_KEY');
  // 联调等待最长 25 秒，不改动用户配置文件；SDK 自动重试仍为 0。
  env.AI_TIMEOUT_MS = '25000';
  const adapter = createAdapter(env);
  let providerDiagnostic;
  const app = createApp({
    ...adapter,
    async extractLifeEvents(input) {
      try { return await adapter.extractLifeEvents(input); }
      catch (e) {
        // 不保存供应商错误正文、请求头、请求对象或密钥。
        providerDiagnostic = { status: Number.isInteger(e.status) ? e.status : undefined, code: safeCode(e.code), exception: safeCode(e.constructor && e.constructor.name), connectionCode: safeCode(e.cause && e.cause.code) };
        throw e;
      }
    }
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  const report = { testedAt: new Date().toISOString(), model: env.AI_TEXT_MODEL || 'qwen3.7-flash', realAIRequested: true, realAISucceeded: false, syntheticStory: true, story, inputVersion: 1, checks: [] };
  try {
    const started = Date.now();
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/extract-events', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: story, person: { name: '测试爸爸', birthYear: null, bio: '' }, inputVersion: 1 }),
      signal: AbortSignal.timeout(30000)
    });
    report.elapsedMs = Date.now() - started;
    report.httpStatus = response.status;
    const result = await response.json();
    if (!response.ok || !result.ok) { report.error = result.error; report.providerDiagnostic = providerDiagnostic; process.exitCode = 1; return; }
    report.realAISucceeded = true;
    report.events = result.data.events;
    const events = report.events;
    const check = (name, passed) => report.checks.push({ name, passed: !!passed });
    check('统一 API 成功响应且输入版本一致', result.data.inputVersion === 1);
    check('材料形成可核对的记忆候选，不固定候选数量', events.length > 0);
    check('全部证据来自本次故事连续原文', events.every(e => story.includes(e.evidenceQuote)));
    check('相关人物全部使用原文明示姓名或称谓', events.every(e => e.people.every(p => p.trim() && story.includes(p))));
    const relocation = events.find(e => /迁居|搬到/.test(e.title + e.summary));
    const work = events.find(e => /粮站/.test(e.title + e.summary));
    check('迁居与开始工作的内容均保留，可灵活合并或拆分', relocation && work);
    check('已提及的县城与粮站保留在整理内容中', events.some(e => /县城/.test(e.location + e.summary)) && events.some(e => /粮站/.test(e.location + e.summary)));
    check('1986年前后保留原貌，不补月份日期或年份范围', [relocation, work].every(e => e && e.time.raw === '1986年前后' && e.time.approximate && e.time.precision === 'year' && [e.time.month, e.time.day, e.time.endYear].every(x => x === null)));
    const childhood = events.find(e => /外婆/.test(e.title + e.summary));
    check('小时候不编造年份和地点', childhood && childhood.time.raw === '小时候' && childhood.time.precision === 'unknown' && [childhood.time.startYear, childhood.time.endYear, childhood.time.month, childhood.time.day, childhood.location].every(x => x === null));
    const school = events.find(e => /成人学校/.test(e.title + e.summary));
    check('读书记忆保留已提及的学校', school && /成人学校/.test(school.location + school.summary));
    check('1992年9月保留月份精度，不补具体日', school && school.time.raw === '1992年9月' && school.time.precision === 'month' && school.time.startYear === 1992 && school.time.month === 9 && school.time.day === null);
    const retirement = events.find(e => /退休/.test(e.title + e.summary));
    check('2001年退休不补日期或地点', retirement && retirement.time.startYear === 2001 && retirement.time.precision === 'year' && [retirement.time.month, retirement.time.day, retirement.location].every(x => x === null));
    // 用真实返回的候选走原有入馆逻辑，但只写隔离的内存 Storage。
    let snapshot;
    const storage = { getStorageSync: () => snapshot ? copy(snapshot) : '', setStorageSync: (key, value) => { snapshot = copy(value); } };
    const repo = createRepository(storage);
    repo.savePerson({ name: '测试爸爸', birthYear: '', bio: '' });
    const record = repo.createRecord('text');
    const saved = repo.saveRecord(record.id, { currentText: story }, true);
    const batch = repo.storeBatch(record.id, saved.inputVersion, story, events);
    repo.confirmBatch(batch.id, false);
    repo.confirmBatch(batch.id, false);
    const state = repo.read();
    const views = groupEvents(state.events);
    check('真实候选可确认入馆、自动建馆且重复确认不重复创建', state.museum && state.events.length === events.length && state.events.every(e => e.recordId === record.id && e.batchId === batch.id));
    check('同源视图保留已知时间与时间待补充的记忆', views.dated.length > 0 && views.undated.length > 0);
    report.allPassed = report.checks.every(c => c.passed);
    if (!report.allPassed) process.exitCode = 1;
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.mkdirSync(path.join(root, '.checks'), { recursive: true });
    fs.writeFileSync(path.join(root, '.checks/qwen-live-result.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  }
}
main().catch(() => { console.error('联调未完成，请检查本地服务、配置和网络；未输出密钥或供应商错误正文。'); process.exitCode = 1; });
