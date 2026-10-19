// 使用 preview-guidance.js 准备的隔离项目；模拟录音手势和转写，不使用真实麦克风、云端或 AI。
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const output = path.resolve(__dirname, '../.checks');
async function verify() {
  const automator = require('../server/node_modules/miniprogram-automator');
  const mini = await automator.connect({ wsEndpoint: process.env.WECHAT_GUIDANCE_URL || 'ws://127.0.0.1:9430' });
  const errors = []; mini.on('exception', value => errors.push(value)); let stage = '准备虚构资料'; console.log("验证：" + stage);
  fs.writeFileSync(path.join(output, 'inline-voice-ui-result.json'), JSON.stringify({ passed: false, status: 'running' }));
  try {
    await mini.evaluate(() => { if (!getApp().globalData.previewRepo) throw new Error('只能用于隔离预览'); getApp().resetPreview(); wx.setStorageSync('lifeMuseum.reading.v1', { size: 20, voiceControl: 'hold' }); return true; });
    await mini.mockWxMethod('getPrivacySetting', { needAuthorization: false }); await mini.mockWxMethod('getSetting', { authSetting: { 'scope.record': true } }); await mini.mockWxMethod('authorize', { errMsg: 'authorize:ok' });
    await mini.reLaunch('/pages/guided/index?topic=school'); let page = await mini.currentPage(); await page.waitFor('textarea');
    await mini.evaluate(() => { getApp().installVoicePreview(getCurrentPages().slice(-1)[0]); return true; });
    stage = '切换语音'; console.log("验证：" + stage); await (await page.$('.mode-toggle')).tap(); await page.waitFor(async () => (await page.data()).voiceMode); assert.equal(page.path, 'pages/guided/index'); await mini.screenshot({ path: path.join(output, 'inline-voice-idle.png') });
    stage = '模拟按住'; console.log("验证：" + stage); await mini.evaluate(async () => { await getCurrentPages().slice(-1)[0].holdStart({ touches: [{ clientY: 600 }] }); return true; });
    assert.equal((await page.data()).voiceRecording, true); await mini.screenshot({ path: path.join(output, 'inline-voice-recording.png') });
    stage = '模拟上滑取消'; console.log("验证：" + stage); await mini.evaluate(() => { getCurrentPages().slice(-1)[0].holdMove({ touches: [{ clientY: 500 }] }); return true; }); assert.equal((await page.data()).voiceCancel, true); await mini.screenshot({ path: path.join(output, 'inline-voice-cancel.png') });
    await mini.evaluate(() => { getCurrentPages().slice(-1)[0].holdEnd(); return true; }); assert.equal((await page.data()).voiceRecording, false);
    assert.equal(await mini.evaluate(() => getApp().globalData.previewRepo.read().records.filter(r => r.sourceType === 'voice').length), 0);
    stage = '模拟松手转写'; console.log("验证：" + stage); await mini.evaluate(async () => { const p = getCurrentPages().slice(-1)[0]; await p.holdStart({ touches: [{ clientY: 600 }] }); p.holdEnd(); return true; });
    await page.waitFor(async () => !(await page.data()).voiceBusy && (await page.data()).hasDraft);
    let data = await page.data(); assert.equal(data.voiceMode, false); assert.equal(data.answerCount, 0); assert.equal(data.voiceDraftCount, 1); assert.match(data.draft, /数学题/); assert.equal(data.text, ''); await mini.screenshot({ path: path.join(output, 'inline-voice-transcribed.png') });
    stage = '核对修改后发送'; console.log("验证：" + stage); await (await page.$('textarea')).input('张老师常在大树下，给我们讲数学题。'); await (await page.$('.send-button')).tap(); await page.waitFor(async () => (await page.data()).answerCount === 1);
    data = await page.data(); assert.match(data.record.currentText, /讲数学题/); assert.equal(data.messages[1].sources.length, 1); await mini.screenshot({ path: path.join(output, 'inline-voice-sent.png') });
    stage = '点击录音取消'; console.log("验证：" + stage); await mini.evaluate(() => { const p = getCurrentPages().slice(-1)[0]; p.chooseVoiceControl({ currentTarget: { dataset: { control: 'tap' } } }); p.voice(); return true; }); await (await page.$('.tap-to-talk')).tap(); await page.waitFor(async () => (await page.data()).voiceRecording);
    await mini.screenshot({ path: path.join(output, 'elder-tap-recording.png') }); await (await page.$('.cancel-voice')).tap(); await page.waitFor(async () => !(await page.data()).voiceBusy); assert.equal(await mini.evaluate(() => getApp().globalData.previewRepo.read().records.filter(r => r.sourceType === 'voice').length), 1);
    stage = '点击结束转文字'; console.log("验证：" + stage); await (await page.$('.tap-to-talk')).tap(); await page.waitFor(async () => (await page.data()).voiceRecording); await (await page.$('.tap-to-talk')).tap(); await page.waitFor(async () => !(await page.data()).voiceBusy && (await page.data()).hasDraft); assert.match((await page.data()).draft, /数学题/); assert.equal((await page.data()).answerCount, 1);
    stage = '首页直接录音'; console.log("验证：" + stage); await mini.reLaunch('/pages/life/index'); page = await mini.currentPage(); const direct = await page.$$('.direct-entry button'); await direct[1].tap(); await page.waitFor(3200); page = await mini.currentPage(); assert.equal(page.path, 'pages/voice/index');
    data = await page.data(); assert.equal(data.record.sourceType, 'voice'); assert.equal(data.guideParent, undefined); assert.equal(data.record.audioPath, null); assert.ok(await page.$('.recorder')); await mini.screenshot({ path: path.join(output, 'voice-full-recorder.png') });
    assert.equal(errors.length, 0); fs.writeFileSync(path.join(output, 'inline-voice-ui-result.json'), JSON.stringify({ passed: true, runtimeExceptions: errors, simulatedGestures: true, tapStartStopCancel: true, realMicrophone: false, realAI: false, realCloud: false, screenshots: ['inline-voice-idle.png', 'inline-voice-recording.png', 'inline-voice-cancel.png', 'inline-voice-transcribed.png', 'inline-voice-sent.png', 'elder-tap-recording.png', 'voice-full-recorder.png'] }, null, 2));
    console.log('隔离模拟验证通过：语音切换、按住/取消、转写入输入框、修改发送、原声来源及完整录音入口。');
  } catch (e) { fs.writeFileSync(path.join(output, 'inline-voice-ui-result.json'), JSON.stringify({ passed: false, stage, error: e.message, runtimeExceptions: errors }, null, 2)); e.message = stage + ': ' + e.message; throw e; }
  finally { await mini.restoreWxMethod('getPrivacySetting').catch(() => {}); await mini.restoreWxMethod('getSetting').catch(() => {}); await mini.restoreWxMethod('authorize').catch(() => {}); mini.disconnect(); }
}
verify().catch(e => { console.error(e.stack); process.exitCode = 1; });
