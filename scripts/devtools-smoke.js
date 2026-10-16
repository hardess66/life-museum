// 只验证未登录入口与页面渲染，不创建云端用户、不修改已有故事。
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const automator = require('../server/node_modules/miniprogram-automator');
const output = path.resolve(__dirname, '../.checks'); fs.mkdirSync(output, { recursive: true });
async function run() {
  const mini = await automator.connect({ wsEndpoint: process.env.WECHAT_AUTOMATION_URL || 'ws://127.0.0.1:9420' });
  const errors = [], checks = []; mini.on('exception', e => errors.push(e));
  const navigate = async url => { await mini.evaluate(url => { wx.reLaunch({ url }); return true; }, url); await new Promise(resolve => setTimeout(resolve, 1200)); for (let i = 0; i < 32; i++) { const page = await mini.currentPage(); if (page && page.path === 'pages/login/index') return; await new Promise(resolve => setTimeout(resolve, 250)); } };
  try {
    const session = await mini.callWxMethod('getStorageSync', 'life.session.v2');
    if (session && session.user) throw new Error('当前模拟器已登录，为保护用户状态，请在未登录的独立模拟器运行入口检查。');
    await navigate('/pages/life/index');
    let page = await mini.currentPage(); assert.equal(page.path, 'pages/login/index');
    assert.match(await (await page.$('button.primary')).text(), /微信登录/); checks.push('未登录无法进入人生页，微信登录按钮可见');
    await mini.screenshot({ path: path.join(output, 'v2-login.png') });
    if (!require('../miniprogram/config').CLOUD_ENV_ID) {
      await (await page.$('button.primary')).tap(); await page.waitFor(400); assert.match((await page.data()).error, /云开发环境/); checks.push('环境未填写时明确提示，不创建匿名档案');
    }
    await navigate('/pages/family/index'); page = await mini.currentPage(); assert.equal(page.path, 'pages/login/index'); checks.push('家族页也要求登录');
    assert.equal(errors.length, 0, '存在运行时异常');
    fs.writeFileSync(path.join(output, 'devtools-v2-result.json'), JSON.stringify({ checks, runtimeExceptions: errors, realCloud: false, realAI: false, realMicrophone: false }, null, 2));
    checks.forEach(x => console.log('PASS ' + x));
  } finally { mini.disconnect(); }
}
run().catch(e => { console.error(e.stack); process.exitCode = 1; });
