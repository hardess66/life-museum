// 只读验收：连接已打开的微信模拟器，从真实云端恢复到独立的空缓存。
// 需先用虚构人物完成联调，并提供 .checks/cloud-live-context.json / cloud-live-story.json。
const fs = require('node:fs');
const assert = require('node:assert/strict');
const automator = require('../server/node_modules/miniprogram-automator');
const { createSyncEngine } = require('../miniprogram/services/syncEngine');
const context = JSON.parse(fs.readFileSync('.checks/cloud-live-context.json', 'utf8'));
const story = JSON.parse(fs.readFileSync('.checks/cloud-live-story.json', 'utf8'));
async function run() {
  const mini = await automator.connect({ wsEndpoint: process.env.WECHAT_AUTOMATION_URL || 'ws://127.0.0.1:9420' });
  let engine;
  try {
    const remote = async (action, data = {}) => {
      const result = await mini.evaluate(async payload => (await wx.cloud.callFunction({ name: 'lifeMuseum', data: payload })).result, { ...data, action });
      if (!result.ok) throw Object.assign(new Error(result.error.message), { code: result.error.code });
      return result.data;
    };
    const health = await remote('health'); assert.equal(health.aiConfigured, true);
    const catalog = await remote('catalog'), family = catalog.families.find(f => f.id === context.familyId);
    assert.ok(family); const person = family.people.find(p => p.id === context.personId); assert.ok(person);
    const disk = new Map();
    engine = createSyncEngine({ context: { ...context, userId: catalog.user.id, person: person.person }, vault: { read: k => disk.has(k) ? JSON.parse(disk.get(k)) : null, write: (k, v) => disk.set(k, JSON.stringify(v)) }, remote });
    await engine.sync(); const state = engine.read(), record = state.records.find(r => r.id === story.recordId);
    assert.ok(record); assert.equal(record.originalText, story.story); assert.equal(record.currentText, story.story);
    const events = state.events.filter(e => e.recordId === record.id && e.status === 'confirmed');
    assert.equal(events.length, 6);
    for (const event of events) { assert.equal(event.personId, context.personId); assert.ok(story.story.includes(event.evidenceQuote)); }
    const local = await mini.evaluate(userId => {
      const session = wx.getStorageSync('life.session.v2');
      const pointer = wx.getStorageSync('life.v2.person_' + userId + '_' + session.personId);
      return pointer ? JSON.parse(wx.getFileSystemManager().readFileSync(pointer.path, 'utf8')) : null;
    }, catalog.user.id);
    assert.ok(local); assert.equal(local.operations.length, 0); assert.equal(local.state.events.filter(e => e.status === 'confirmed').length, 6);
    const history = await remote('history', { personId: context.personId }), backups = await remote('backups', { personId: context.personId });
    assert.ok(history.versions.length); assert.ok(backups.backups.length);
    const report = { checkedAt: new Date().toISOString(), envId: require('../miniprogram/config').CLOUD_ENV_ID, realCloud: true, realTextAI: true, realMicrophone: false, realSecondDevice: false, userId: catalog.user.id, personId: context.personId, revision: engine.journal().revision, recordCount: state.records.length, confirmedNodes: events.length, pendingOperations: local.operations.length, freshCacheRestored: true, originalTextMatches: true, evidenceQuotesMatch: true, historyVersions: history.versions.length, backupVersions: backups.backups.length, nodes: events.map(e => ({ title: e.title, time: e.time.raw, location: e.location })) };
    fs.writeFileSync('.checks/cloud-live-result.json', JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
  } finally { if (engine) engine.dispose(); mini.disconnect(); }
}
run().catch(e => { console.error(e.message); process.exitCode = 1; });
