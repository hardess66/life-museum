// 独立模拟器中的虚构资料和协议替身；不连接云端、不调用真实 AI、不请求麦克风。
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..'), output = path.join(root, '.checks'), project = path.join(output, 'guidance-preview');
function prepare() {
  fs.mkdirSync(project, { recursive: true }); fs.cpSync(path.join(root, 'miniprogram'), path.join(project, 'miniprogram'), { recursive: true });
  const config = JSON.parse(fs.readFileSync(path.join(root, 'project.config.json'), 'utf8')); config.projectname = 'life-guidance-isolated-preview'; delete config.cloudfunctionRoot;
  fs.writeFileSync(path.join(project, 'project.config.json'), JSON.stringify(config, null, 2));
  fs.writeFileSync(path.join(project, 'miniprogram/app.js'), `const { createRepository, setRepositoryFactory } = require('./services/repository');
const { emptyTime } = require('./utils/events');
const api = require('./services/apiClient');
const account = require('./services/account');
App({ globalData: {}, onLaunch() { this.resetPreview(); }, resetPreview() {
  let state; const repo = createRepository({ getStorageSync: () => state || '', setStorageSync: (key, value) => { state = value; } });
  repo.savePerson({ name: '示例人物', birthYear: 1958, bio: '界面验证使用的虚构资料' }); setRepositoryFactory(() => repo); this.globalData.previewRepo = repo;
  repo.status = () => ({ label: '已存本机 · 隔离测试未连接云端' });
  account.getRepository = () => repo; account.snapshot = () => ({ familyId: 'preview', families: [{ id: 'preview', name: '示例家庭' }] });
  const r = repo.createRecord('text'), saved = repo.saveRecord(r.id, { currentText: '和好友在校园湖边散步。' }, true);
  const b = repo.storeBatch(r.id, saved.inputVersion, saved.currentText, [{ title: '校园湖边的一次散步', summary: saved.currentText, type: '友情', location: '校园湖边', people: ['好友'], time: emptyTime(), evidenceQuote: saved.currentText, issues: [] }]); repo.confirmBatch(b.id, false);
  repo.createGuidedRecord('school');
  api.extract = input => Object.assign(Promise.resolve({ inputVersion: input.inputVersion, events: [{ title: '记忆里的张老师', summary: input.text, type: '求学', location: null, people: [], time: emptyTime(), evidenceQuote: input.text, issues: ['界面测试替身，请勿作为真实 AI 效果评估。'] }] }), { abort() {} });
  api.guide = input => Object.assign(Promise.resolve({ guidanceVersion: input.guidanceVersion, question: '张老师上课时，有没有一个让你一直记得的举动？' }), { abort() {} });
  api.transcribe = () => Object.assign(Promise.resolve({ text: '张老师常在校园的大树下，耐心地给我们讲数学题。' }), { abort() {} });
}, setTranscriptionFailure(fail) {
  api.transcribe = () => Object.assign(fail ? Promise.reject(new Error('网络不可用，请联网后重试')) : Promise.resolve({ text: '张老师常在校园的大树下，耐心地给我们讲数学题。' }), { abort() {} });
}, installVoicePreview(page) {
  const repo = this.globalData.previewRepo; let listener, parentId, active = false;
  page._inlineRecorder = {
    subscribe(id, fn) { listener = fn; return () => { if (listener === fn) listener = null; }; },
    pendingSession() { return null; }, retry() {},
    start(id, options) { parentId = options.parentId; active = true; if (listener) listener({ recording: true, seconds: 2 }); },
    cancel() { active = false; if (listener) listener({ recording: false, cancelled: true }); },
    stop(id, leaving) { if (!active) return; active = false; const record = repo.createRecord('voice', parentId), saved = repo.attachAudio(record.id, 'cloud://isolated-preview/source.mp3', 2200); if (listener) listener({ recording: false, record: saved, interrupted: !!leaving }); }
  };
} });\n`);
  console.log('已准备隔离预览项目：' + project);
}
async function verify() {
  const automator = require('../server/node_modules/miniprogram-automator');
  const mini = await automator.connect({ wsEndpoint: process.env.WECHAT_GUIDANCE_URL || 'ws://127.0.0.1:9430' });
  const errors = []; mini.on('exception', value => errors.push(value));
  const transportWarnings = [];
  let stage = '首页'; console.log("验证：" + stage);
  fs.writeFileSync(path.join(output, 'guidance-ui-result.json'), JSON.stringify({ passed: false, status: 'running' }));
  try {
    await mini.evaluate(() => { if (!getApp().globalData.previewRepo) throw new Error('只能在隔离预览项目运行'); getApp().resetPreview(); wx.setStorageSync('lifeMuseum.reading.v1', { size: 20, voiceControl: 'tap' }); return true; });
    await mini.reLaunch('/pages/life/index'); let page = await mini.currentPage(); await page.waitFor(250);
    assert.equal((await page.data()).person.name, '示例人物'); assert.ok(await page.$('.invitation')); await mini.screenshot({ path: path.join(output, 'guidance-home.png') });
    assert.equal((await page.data()).resume, null, '空对话不应显示续聊');
    stage = '点击说一段往事'; console.log("验证：" + stage); await (await page.$('.begin-chat')).tap(); await page.waitFor(3200); page = await mini.currentPage(); assert.equal(page.path, 'pages/guided/index'); assert.equal((await page.data()).voiceMode, true); stage = '聊天输入区'; console.log("验证：" + stage); await (await page.$('.mode-toggle')).tap(); await page.waitFor('textarea');
    const resumeId = (await page.data()).record.id;
    await mini.evaluate(() => { const repo = getApp().globalData.previewRepo, record = getCurrentPages().slice(-1)[0].data.record; repo.setGuidedSmart(record.id, true); getCurrentPages().slice(-1)[0].reload(); });
    stage = '输入回答'; console.log("验证：" + stage); await (await page.$('textarea')).input('张老师教我们数学，他总会耐心地把题目讲第二遍。');
    stage = '发送回答'; console.log("验证：" + stage);
    try { await (await page.$('.send-button')).tap(); }
    catch (error) { const state = await page.data(); if (!/timeout waiting for automator response/.test(error.message) || state.messages.length !== 3 || state.draft !== '' || state.asking) throw error; transportWarnings.push('发送点击回执超时，但页面状态确认回答与追问均已完成'); }
    await page.waitFor(async () => !(await page.data()).asking && (await page.data()).messages.length === 3);
    const data = await page.data(); assert.equal(data.messages.length, 3); assert.match(data.messages[2].content, /张老师/); assert.equal(data.text.includes('举动'), false); await page.waitFor(220); await mini.screenshot({ path: path.join(output, 'guidance-chat.png') });
    stage = '模拟键盘跟随'; console.log("验证：" + stage); const fullHeight = data.viewportHeight;
    await mini.evaluate(() => { getCurrentPages().slice(-1)[0].keyboardChanged({ detail: { height: 240 } }); return true; }); await page.waitFor(200);
    assert.equal((await page.data()).viewportHeight, fullHeight - 240);
    const composer = await page.$('.composer'), shell = await page.$('.guided-page');
    assert.ok((await composer.offset()).top + Number((await composer.size()).height) <= (await shell.offset()).top + Number((await shell.size()).height) + 2, '键盘跟随时输入区超出视区');
    await mini.evaluate(() => { getCurrentPages().slice(-1)[0].keyboardChanged({ detail: { height: 0 } }); return true; }); await page.waitFor(350); assert.equal((await page.data()).viewportHeight, fullHeight);
    stage = '连同最后一句整理'; console.log("验证：" + stage); await (await page.$('textarea')).input('我们常坐在校园的大树下听他讲题。'); assert.equal((await page.data()).hasDraft, true); await mini.screenshot({ path: path.join(output, 'guidance-final-input.png') });
    await (await page.$('.organize-button')).tap(); await page.waitFor(async () => !!(await page.data()).preview); assert.equal((await page.data()).preview.count, 1); assert.match((await page.data()).text, /大树下/); assert.equal((await page.data()).draft, ''); await mini.screenshot({ path: path.join(output, 'guidance-story-preview.png') });
    stage = '打开核对页'; console.log("验证：" + stage); await mini.navigateTo('/pages/confirm/index?id=' + (await page.data()).preview.id); page = await mini.currentPage(); assert.equal(page.path, 'pages/confirm/index'); await page.waitFor('.candidate'); assert.equal((await page.data()).candidates.length, 1);
    await mini.reLaunch('/pages/life/index'); page = await mini.currentPage(); assert.equal((await page.data()).resume.id, resumeId); assert.match((await page.data()).resume.snippet, /大树下/); assert.equal((await page.data()).count, 1); await mini.screenshot({ path: path.join(output, 'guidance-home-resume.png') });
    stage = '继续已有草稿'; console.log("验证：" + stage); await (await page.$('.begin-chat')).tap(); await page.waitFor(3200); page = await mini.currentPage(); assert.equal((await page.data()).record.id, resumeId); assert.ok((await page.data()).preview); await (await page.$('.organize-button')).tap(); await page.waitFor(3200); page = await mini.currentPage(); assert.equal(page.path, 'pages/confirm/index');
    assert.equal(errors.length, 0); fs.writeFileSync(path.join(output, 'guidance-ui-result.json'), JSON.stringify({ passed: true, runtimeExceptions: errors, transportWarnings, simulatedKeyboard: true, finalInputIncluded: true, resumedExistingPreview: true, realAI: false, realCloud: false, realMicrophone: false, screenshots: ['guidance-home.png', 'guidance-home-resume.png', 'guidance-chat.png', 'guidance-final-input.png', 'guidance-story-preview.png'] }, null, 2));
    console.log('独立模拟器验证通过：入口、智能追问替身、故事草稿、核对页及续聊；没有连接真实云端或调用真实 AI。');
  } catch (error) { fs.writeFileSync(path.join(output, 'guidance-ui-result.json'), JSON.stringify({ passed: false, stage, error: error.message, runtimeExceptions: errors, transportWarnings }, null, 2)); error.message = stage + ': ' + error.message; throw error; } finally { mini.disconnect(); }
}
if (process.argv.includes('--prepare')) prepare(); else verify().catch(error => { console.error(error.stack); process.exitCode = 1; });
