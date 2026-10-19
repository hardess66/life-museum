// Isolated simulator only: fictitious records, no real AI/cloud/microphone.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const output = path.resolve(__dirname, '../.checks');
async function verify() {
  const automator = require('../server/node_modules/miniprogram-automator');
  const mini = await automator.connect({ wsEndpoint: process.env.WECHAT_GUIDANCE_URL || 'ws://127.0.0.1:9430' });
  const errors = [], measurements = []; let stage = '准备'; console.log("验证：" + stage); mini.on('exception', e => errors.push(e));
  const resultFile = path.join(output, 'reading-ui-result.json'); fs.writeFileSync(resultFile, JSON.stringify({ passed: false, status: 'running' }));
  async function font(page, selector, expected) {
    const el = await page.$(selector); assert.ok(el, selector); const value = await el.style('font-size'); assert.equal(parseFloat(value), expected, selector + ' 字号');
    measurements.push({ page: page.path, selector, font: value }); return el;
  }
  async function within(page, selector) {
    const shell = await page.$('.page'), el = await page.$(selector), left = await el.offset(), size = await el.size(), frame = await shell.size();
    assert.ok(Number(size.width) + left.left <= Number(frame.width) + 2, selector + ' 右侧溢出');
  }
  try {
    await mini.evaluate(() => { if (!getApp().globalData.previewRepo) throw new Error('仅限隔离预览'); getApp().resetPreview(); wx.setStorageSync('lifeMuseum.reading.v1', { size: 20, voiceControl: 'tap' }); return true; });
    stage = '默认20字号'; console.log("验证：" + stage); await mini.reLaunch('/pages/life/index'); let page = await mini.currentPage(); await page.waitFor(250);
    assert.equal((await page.data()).showTopics, false); assert.equal((await page.data()).readingSize, 20); await font(page, '.member-button', 20); await font(page, '.home-context', 18);
    const initialNav = await mini.evaluate(() => { const bar = getCurrentPages().slice(-1)[0].getTabBar(); return { selected: bar.data.selected, size: bar.data.labelSize, count: bar.data.tabs.length }; }); assert.deepEqual(initialNav, { selected: 0, size: 18, count: 4 });
    const begin = await page.$('.begin-chat'); assert.ok(Number((await begin.size()).height) >= 60); await mini.screenshot({ path: path.join(output, 'elder-home-20.png') });
    stage = '更多话题'; console.log("验证：" + stage); await (await page.$('.topic-heading')).tap(); await page.waitFor('.topic-list'); assert.equal((await page.$$('.topic-button')).length, 4); await (await page.$('.topic-heading')).tap();
    stage = '大字导航切换'; console.log("验证：" + stage); await mini.evaluate(() => { getCurrentPages().slice(-1)[0].getTabBar().switchTab({ currentTarget: { dataset: { index: 3 } } }); return true; }); await page.waitFor(3200); page = await mini.currentPage(); assert.equal(page.path, 'pages/mine/index');
    stage = '设置最大字号'; console.log("验证：" + stage); await page.waitFor('.reading-settings'); const sizes = await page.$$('.reading-options button'); await sizes[2].tap(); await page.waitFor(async () => (await page.data()).readingSize === 24); assert.equal(await mini.evaluate(() => getCurrentPages().slice(-1)[0].getTabBar().data.labelSize), 22); await mini.screenshot({ path: path.join(output, 'elder-settings-24.png') });
    stage = '最大字号首页'; console.log("验证：" + stage); await mini.switchTab('/pages/life/index'); page = await mini.currentPage(); assert.equal((await page.data()).readingSize, 24); await font(page, '.member-button', 24); await within(page, '.begin-chat'); await within(page, '.home-header'); await mini.screenshot({ path: path.join(output, 'elder-home-24.png') });
    stage = '最大字号聊天'; console.log("验证：" + stage); await (await page.$('.begin-chat')).tap(); await page.waitFor(3200); page = await mini.currentPage(); await page.waitFor('.tap-to-talk'); assert.equal((await page.data()).voiceControl, 'tap'); await font(page, '.message-bubble', 24); await within(page, '.tap-to-talk');
    const scroll = await page.$('.conversation-scroll'); assert.ok(Number((await scroll.size()).height) >= 100, '最大字号仍应有可读的对话区'); await mini.screenshot({ path: path.join(output, 'elder-chat-24.png') });
    stage = '最大字号打字与键盘'; console.log("验证：" + stage); await (await page.$('.mode-toggle')).tap(); await page.waitFor('textarea'); await font(page, 'textarea', 24);
    await (await page.$('textarea')).input('张老师常常给我们讲数学题。'); await (await page.$('.send-button')).tap(); await page.waitFor(async () => (await page.data()).answerCount === 1);
    const originalHeight = (await page.data()).viewportHeight;
    await mini.evaluate(() => { getCurrentPages().slice(-1)[0].keyboardChanged({ detail: { height: 240 } }); return true; }); await page.waitFor(200);
    const composer = await page.$('.composer'), shell = await page.$('.page'); assert.ok((await composer.offset()).top + Number((await composer.size()).height) <= Number((await shell.size()).height) + (await shell.offset()).top + 2);
    await mini.screenshot({ path: path.join(output, 'elder-keyboard-24.png') });
    await mini.evaluate(() => { getCurrentPages().slice(-1)[0].keyboardChanged({ detail: { height: 0 } }); return true; }); await page.waitFor(350); assert.equal((await page.data()).viewportHeight, originalHeight);
    stage = '最大字号表单'; console.log("验证：" + stage); await mini.navigateTo('/pages/profile/index'); page = await mini.currentPage(); assert.equal(page.path, 'pages/profile/index'); await font(page, 'input', 24); await within(page, 'input'); assert.ok(Number((await (await page.$('input')).size()).height) >= 60); await mini.screenshot({ path: path.join(output, 'elder-profile-24.png') });
    stage = '独立组件字号'; console.log("验证：" + stage); const eventId = await mini.evaluate(() => getApp().globalData.previewRepo.read().events[0].id); await mini.reLaunch('/pages/event-detail/index?id=' + eventId); page = await mini.currentPage(); assert.equal(page.path, 'pages/event-detail/index');
    await mini.evaluate(() => { getCurrentPages().slice(-1)[0].edit(); return true; }); await page.waitFor(300);
    const form = await page.$('#event-editor'), input = await form.$('input'), label = await form.$('.label');
    assert.equal(parseFloat(await input.style('font-size')), 24); assert.equal(parseFloat(await label.style('font-size')), 22); assert.ok(Number((await input.size()).height) >= 60); await mini.screenshot({ path: path.join(output, 'elder-event-form-24.png') });
    assert.equal(errors.length, 0); fs.writeFileSync(resultFile, JSON.stringify({ passed: true, measurements, globalFontPersistence: true, maximumFontForm: true, maximumFontKeyboard: true, runtimeExceptions: errors, realAI: false, realCloud: false, realMicrophone: false }, null, 2));
    console.log('适老化隔离验证通过：20/24字号、全局恢复、主入口、话题折叠、最大字号键盘及原生表单组件。');
  } catch (e) { fs.writeFileSync(resultFile, JSON.stringify({ passed: false, stage, error: e.message, measurements, runtimeExceptions: errors }, null, 2)); e.message = stage + ': ' + e.message; throw e; }
  finally { mini.disconnect(); }
}
verify().catch(e => { console.error(e.stack); process.exitCode = 1; });
