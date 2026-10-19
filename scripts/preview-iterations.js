// Three iteration checks against the isolated project prepared by preview-guidance.js.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const output = path.resolve(__dirname, '../.checks');
async function round1(mini) {
  await mini.evaluate(() => { if (!getApp().globalData.previewRepo) throw new Error('只能在隔离项目运行'); getApp().resetPreview(); wx.setStorageSync('lifeMuseum.reading.v1', { size: 24, voiceControl: 'tap' }); const repo = getApp().globalData.previewRepo; for (let i = 0; i < 47; i++) { const r = repo.createRecord('text'); repo.saveRecord(r.id, { title: '校园往事 ' + i, currentText: '张老师在校园讲数学题 ' + i }, true); } const p = repo.createGuidedRecord('school'); repo.saveGuidedDraft(p.id, '还记得操场旁边的大树。'); return true; });
  await mini.reLaunch('/pages/records/index'); let page = await mini.currentPage(); await page.waitFor('.record-card');
  assert.equal((await page.data()).totalCount, 49); assert.equal((await page.data()).records.length, 20); assert.equal((await page.data()).hasMore, true); await mini.screenshot({ path: path.join(output, 'iteration1-records.png') });
  await (await page.$('.library-search input')).input('张老师'); await page.waitFor(async () => (await page.data()).resultCount === 47); assert.equal((await page.data()).records.length, 20);
  await (await page.$('.load-more')).tap(); await page.waitFor(async () => (await page.data()).records.length === 40); assert.equal(new Set((await page.data()).records.map(r => r.id)).size, 40);
  const filters = await page.$$('.library-filters button'); await filters[2].tap(); await page.waitFor(async () => (await page.data()).filter === 'done'); assert.equal((await page.data()).resultCount, 0); await mini.screenshot({ path: path.join(output, 'iteration1-no-results.png') });
  await (await page.$('.library-search button')).tap(); await page.waitFor(async () => (await page.data()).query === '' && (await page.data()).resultCount === 1);
  await filters[1].tap(); await page.waitFor(async () => (await page.data()).filter === 'pending'); assert.equal((await page.data()).resultCount, 48);
  await (await page.$('.record-card')).tap(); await page.waitFor(3200); page = await mini.currentPage(); assert.equal(page.path, 'pages/guided/index'); assert.match((await page.data()).draft, /大树/);
  return { searched: 47, initialRows: 20, expandedRows: 40, largestFont: 24, resumedDraft: true };
}
async function round2(mini) {
  await mini.evaluate(() => { if (!getApp().globalData.previewRepo) throw new Error('只能在隔离项目运行'); getApp().resetPreview(); wx.setStorageSync('lifeMuseum.reading.v1', { size: 20, voiceControl: 'tap' }); return true; });
  await mini.reLaunch('/pages/life/index'); let page = await mini.currentPage();
  await mini.evaluate(() => { const p = getCurrentPages().slice(-1)[0]; p.begin(); p.begin(); p.begin(); return true; }); await page.waitFor(3200); page = await mini.currentPage(); assert.equal(page.path, 'pages/guided/index'); assert.equal((await mini.pageStack()).length, 2);
  await (await page.$('.mode-toggle')).tap(); await page.waitFor('textarea'); await (await page.$('textarea')).input('张老师常在大树下给我们讲题。'); await (await page.$('.send-button')).tap(); await page.waitFor(async () => (await page.data()).answerCount === 1);
  const rendering = await mini.evaluate(() => { const p = getCurrentPages().slice(-1)[0]; p.reload(); const original = p.setData, calls = []; p.setData = function(patch, done) { calls.push(JSON.stringify(patch).length); return original.call(this, patch, done); }; p.reload(); p.reload(); p.setData = original; return { calls: calls.length, bytes: calls.reduce((a, b) => a + b, 0), recordKeys: Object.keys(p.data.record).sort() }; });
  assert.equal(rendering.calls, 0); assert.deepEqual(rendering.recordKeys, ['id', 'status']); await mini.screenshot({ path: path.join(output, 'iteration2-chat.png') });
  await mini.evaluate(() => { const repo = getApp().globalData.previewRepo, sample = repo.read().events[0]; for (let i = 0; i < 24; i++) { const r = repo.createRecord('text'), saved = repo.saveRecord(r.id, { currentText: '老街上的一次相遇 ' + i }, true); const b = repo.storeBatch(r.id, saved.inputVersion, saved.currentText, [{ title: '老街记忆 ' + i, summary: saved.currentText, evidenceQuote: saved.currentText, time: sample.time, type: '日常', people: [], location: '老街', issues: [] }]); repo.confirmBatch(b.id, false); } return true; });
  await mini.reLaunch('/pages/museum/index'); page = await mini.currentPage(); const data = await page.data(); assert.equal(data.count, 25); assert.equal(data.dated.length + data.undated.length, 12); assert.equal(data.undated[0].evidenceQuote, undefined); await mini.screenshot({ path: path.join(output, 'iteration2-museum.png') });
  await (await page.$('.load-more')).tap(); await page.waitFor(async () => { const d = await page.data(); return d.dated.length + d.undated.length === 24; });
  const switches = await page.$$('.switcher button'); await switches[1].tap(); await page.waitFor(async () => (await page.data()).view === 'timeline'); assert.equal((await page.data()).undated.length, 24); await (await page.$('.load-more')).tap(); await page.waitFor(async () => !(await page.data()).hasMore); assert.equal((await page.data()).undated.length, 25);
  return { duplicateNavigation: '3 clicks, 1 page', unchangedChatReload: rendering, museumRows: [12, 24, 25] };
}
async function main() {
  const automator = require('../server/node_modules/miniprogram-automator'), round = process.argv.includes('--round1') ? 1 : process.argv.includes('--round2') ? 2 : 3;
  const file = path.join(output, 'iteration' + round + '-ui-result.json'); fs.writeFileSync(file, JSON.stringify({ passed: false, status: 'running' }));
  const mini = await automator.connect({ wsEndpoint: process.env.WECHAT_GUIDANCE_URL || 'ws://127.0.0.1:9430' }), errors = []; mini.on('exception', e => errors.push(e));
  try { const detail = await (round === 1 ? round1 : round === 2 ? round2 : () => { throw new Error('本轮验证尚未定义'); })(mini); assert.equal(errors.length, 0); fs.writeFileSync(file, JSON.stringify({ passed: true, detail, runtimeExceptions: errors, realCloud: false, realAI: false, realMicrophone: false }, null, 2)); console.log('第' + round + '轮隔离模拟器验证通过。'); }
  catch (e) { fs.writeFileSync(file, JSON.stringify({ passed: false, error: e.message, runtimeExceptions: errors }, null, 2)); throw e; }
  finally { mini.disconnect(); }
}
main().catch(e => { console.error(e.stack); process.exitCode = 1; });
