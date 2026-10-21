const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { createService, id, pack } = require('../cloudfunctions/lifeMuseum/service');
const { createRepository, initial } = require('../miniprogram/services/repository');
const { createSyncEngine } = require('../miniprogram/services/syncEngine');
const { createVault } = require('../miniprogram/services/localVault');
const fixture = require('../miniprogram/fixtures/example');
const copy = x => x === undefined ? undefined : JSON.parse(JSON.stringify(x));
function memoryStore() {
  const data = new Map(); let lock = Promise.resolve();
  const key = (c, k) => c + ':' + k;
  const api = { async get(c, k) { return copy(data.get(key(c, k))) || null; }, async set(c, k, v) { data.set(key(c, k), copy(v)); }, async remove(c, k) { data.delete(key(c, k)); }, async list(c, where, limit) { return [...data].filter(([k, v]) => k.startsWith(c + ':') && Object.entries(where).every(([a, b]) => v[a] === b)).map(([, v]) => copy(v)).sort((a, b) => b.preservedAt - a.preservedAt).slice(0, limit); }, async scan(c, after, limit) { return [...data].filter(([k, v]) => k.startsWith(c + ':') && v.id > after).map(([, v]) => copy(v)).sort((a, b) => a.id.localeCompare(b.id)).slice(0, limit); } };
  api.transaction = async work => { const previous = lock; let unlock; lock = new Promise(resolve => { unlock = resolve; }); await previous; const changes = new Map(); const tx = { get: async (c, k) => changes.has(key(c, k)) ? copy(changes.get(key(c, k))) : api.get(c, k), set: async (c, k, v) => changes.set(key(c, k), copy(v)), remove: async (c, k) => changes.set(key(c, k), null) }; try { const result = await work(tx); for (const [k, v] of changes) if (v === null) data.delete(k); else data.set(k, v); return result; } finally { unlock(); } };
  return api;
}
async function setup() {
  const store = memoryStore(), files = new Map(), context = { APPID: 'wx_test', OPENID: 'owner' };
  const media = { matches: (file, path) => file === 'cloud://test.bucket/' + path, download: async key => files.get(key), upload: async (path, data) => { const file = 'cloud://test.bucket/' + path; files.set(file, data); return file; }, url: async key => 'https://private.test/' + key };
  let calls = 0; const ai = { configured: true, version: 'test-v1', extract: async () => { calls++; return fixture.events; }, transcribe: async () => { calls++; return fixture.text; } };
  const service = createService(store, media, ai), call = (action, data = {}, who = context) => service.handle(who, { ...data, action });
  const user = (await call('login')).user;
  const { familyId } = await call('createFamily', { name: '测试家族', requestId: 'family_request' });
  const { personId } = await call('createPerson', { familyId, person: { name: '爸爸', birthYear: 1958 }, requestId: 'person_request' });
  const remote = (action, data) => call(action, { personId, ...data });
  let sequence = 0;
  const command = async (method, ...args) => { const { manifest } = await remote('manifest'); return remote('mutate', { baseRevision: manifest.revision, operation: { id: 'operation_' + (++sequence), method, args } }); };
  const state = async () => service.stateFor((await service.access(user.id, personId)).head);
  return { store, files, context, media, ai, service, call, user, familyId, personId, remote, command, state, calls: () => calls };
}
function vault() { const values = new Map(); return { fail: false, read(k) { return copy(values.get(k)) || null; }, write(k, v) { if (this.fail) { const e = new Error('disk full'); e.code = 'STORAGE_WRITE'; throw e; } values.set(k, copy(v)); } }; }
function engine(t, s, disk = vault(), remote = s.remote, prepareAudio) { const e = createSyncEngine({ context: { userId: s.user.id, personId: s.personId, familyId: s.familyId, person: { id: s.personId, name: '爸爸', birthYear: 1958, bio: '' } }, vault: disk, remote, prepareAudio }); t.after(() => e.dispose()); return e; }
async function seed(s, state) { const { head } = await s.service.access(s.user.id, s.personId); const chunks = await s.service.writeChunks(s.personId, state); await s.store.set('people', head.id, { ...head, chunks, person: state.person, nodeCount: state.events.filter(e => e.status === 'confirmed').length }); }
function storyState(personId, count = 0) { let value = initial(), seq = 0; const repo = createRepository({ getStorageSync: () => copy(value), setStorageSync: (k, v) => { value = copy(v); } }, { uid: p => p + '_seed_' + (++seq) }); repo.savePerson({ name: '爸爸', birthYear: 1958 }); value.person.id = personId; for (let left = count; left > 0; left -= 30) { const r = repo.createRecord('text'), saved = repo.saveRecord(r.id, { currentText: fixture.text }, true), b = repo.storeBatch(r.id, saved.inputVersion, saved.currentText, Array.from({ length: Math.min(30, left) }, () => fixture.events[0])); repo.confirmBatch(b.id, false); } return { repo, read: () => copy(value) }; }
test('OpenID 建立账号且重复登录保留家族，客户端伪造身份无效', async () => {
  const s = await setup();
  const before = await s.store.get('users', s.user.id);
  const again = await s.call('login', { openid: 'forged', OPENID: 'forged', APPID: 'forged', userId: 'forged' });
  const stored = await s.store.get('users', s.user.id);
  assert.equal(stored.openid, s.context.OPENID); assert.equal(stored.appid, s.context.APPID);
  assert.equal(again.user.id, s.user.id); assert.equal(stored.createdAt, before.createdAt);
  assert.deepEqual(stored.familyIds, [s.familyId]); assert.equal(again.families[0].people[0].id, s.personId);
  const other = await s.call('login', {}, { APPID: 'different_app', OPENID: s.context.OPENID });
  assert.notEqual(other.user.id, s.user.id); assert.deepEqual(other.families, []);
});

test('身份只来自微信上下文，跨账号/跨人物分片和媒体均不可读', async () => {
  const s = await setup(); await assert.rejects(s.service.handle({}, { action: 'login', OPENID: 'owner' }), { code: 'LOGIN_REQUIRED' });
  const intruder = { APPID: 'wx_test', OPENID: 'other' }; await s.call('login', {}, intruder);
  for (const action of ['manifest', 'chunks', 'history', 'backup']) await assert.rejects(s.call(action, { personId: s.personId, userId: s.user.id, ids: [] }, intruder), { code: 'FORBIDDEN' });
  await assert.rejects(s.remote('chunks', { ids: ['person_someone_else_' + 'a'.repeat(64)] }), { code: 'FORBIDDEN' });
});

test('新用户一次注册创建账号资料、家族和人物，重复请求不重复建档', async () => {
  const store = memoryStore(), service = createService(store, {}, {}), context = { APPID: 'wx_test', OPENID: 'new_owner' };
  const call = data => service.handle(context, data);
  const login = await call({ action: 'login' }); assert.deepEqual(login.families, []);
  const request = { action: 'completeOnboarding', nickname: '小林', familyName: '林家的记忆', personName: '我自己', birthYear: '1990' };
  const [first, second] = await Promise.all([call(request), call(request)]);
  assert.equal(first.familyId, second.familyId); assert.equal(first.personId, second.personId);
  assert.equal(first.user.nickname, '小林'); assert.ok(first.user.registeredAt);
  assert.equal(first.families.length, 1); assert.equal(first.families[0].people.length, 1);
  assert.equal(first.families[0].people[0].name, '我自己');
  const again = await call({ ...request, nickname: '不能覆盖', personName: '不能覆盖' });
  assert.equal(again.user.nickname, '小林'); assert.equal(again.families[0].people[0].name, '我自己');
  assert.equal((await service.access(login.user.id, first.personId)).member.role, 'owner');
  const relogin = await call({ action: 'login' }); assert.equal(relogin.families[0].people[0].id, first.personId);
  await assert.rejects(service.handle({ APPID: 'wx_test', OPENID: 'other' }, { ...request, expectedUser: login.user.id }), {code:'AUTH_CHANGED'});
});

test('首次建档校验失败不残留半个家族，已有家族不被首次注册覆盖', async () => {
  const s = await setup();
  await assert.rejects(s.call('completeOnboarding', {nickname:'账号',familyName:'新家族',personName:'自己'}), {code:'VALIDATION_ERROR'});
  const who = {APPID:'wx_test',OPENID:'blank_new'}; const user = (await s.call('login', {}, who)).user;
  for (const patch of [{nickname:''},{familyName:''},{personName:''},{birthYear:'not-a-year'}]) {
    await assert.rejects(s.call('completeOnboarding', {nickname:'昵称',familyName:'家族',personName:'自己',...patch}, who));
    assert.deepEqual((await s.call('catalog', {}, who)).families, []);
    assert.equal((await s.store.get('users',user.id)).registeredAt, undefined);
  }
});
test('家族支持十位以上人物，创建重试幂等且每人资料隔离', async () => {
  const s = await setup();
  for (let n = 0; n < 10; n++) await s.call('createPerson', { familyId: s.familyId, requestId: 'member_request_' + n, person: { name: '成员' + n } });
  await s.call('createPerson', { familyId: s.familyId, requestId: 'member_request_0', person: { name: '重复' } });
  const catalog = await s.call('catalog'); assert.equal(catalog.families[0].people.length, 11);
  await s.command('createRecord', 'text'); assert.equal((await s.state()).records.length, 1);
  const other = catalog.families[0].people[1]; assert.equal((await s.service.stateFor((await s.service.access(s.user.id, other.id)).head)).records.length, 0);
});
test('只读成员不能修改、上传、备份或恢复', async () => {
  const s = await setup(), who = { APPID: 'wx_test', OPENID: 'viewer' }, userId = id('user', who.APPID + ':' + who.OPENID);
  await s.store.set('memberships', id('membership', s.familyId + ':' + userId), { role: 'viewer', familyId: s.familyId, userId });
  await s.call('manifest', { personId: s.personId }, who);
  for (const action of ['mutate', 'reserveAsset', 'backup', 'restore']) await assert.rejects(s.call(action, { personId: s.personId, requestId: 'restore_request', uploadId: 'upload_request' }, who), { code: 'FORBIDDEN' });
});
test('断网时草稿与队列一起保存，重启后同步并在另一设备恢复', async t => {
  const s = await setup(), disk = vault(); let online = false;
  const e = engine(t, s, disk, (action, data) => { if (!online) return Promise.reject(Object.assign(new Error('offline'), { code: 'CLOUD_NETWORK' })); return s.remote(action, data); });
  const r = e.createRecord('text'); e.saveRecord(r.id, { currentText: '1990年，我到北京读书。' }, true);
  await assert.rejects(e.sync(), { code: 'CLOUD_NETWORK' }); assert.equal(e.status().pending, 2); e.dispose(); online = true;
  const reopened = engine(t, s, disk); await reopened.sync(); assert.equal(reopened.status().pending, 0);
  const newDevice = engine(t, s); await newDevice.sync(); assert.equal(newDevice.read().records[0].originalText, '1990年，我到北京读书。'); assert.equal(newDevice.read().records[0].id, r.id);
});
test('云端提交成功但响应丢失，重试不重复建记录；操作 ID 不可换内容', async t => {
  const s = await setup(), disk = vault(); let lose = true;
  const e = engine(t, s, disk, async (action, data) => { const result = await s.remote(action, data); if (action === 'mutate' && lose) { lose = false; throw Object.assign(new Error('response lost'), { code: 'CLOUD_NETWORK' }); } return result; });
  e.createRecord('text'); const op = e.journal().operations[0]; await assert.rejects(e.sync()); await e.sync(); assert.equal((await s.state()).records.length, 1); assert.equal(e.status().pending, 0);
  await assert.rejects(s.remote('mutate', { baseRevision: 1, operation: { ...op, args: ['voice'] } }), { code: 'OPERATION_REUSED' });
});
test('两设备冲突保留双方，选择云端先存档本机修改', async t => {
  const s = await setup(), a = engine(t, s), b = engine(t, s); await a.sync(); await b.sync();
  a.savePerson({ name: '父亲' }); await a.sync(); b.savePerson({ name: '爸爸的档案' });
  await assert.rejects(b.sync(), { code: 'CONFLICT' }); assert.equal(b.read().person.name, '爸爸的档案'); assert.equal(b.journal().conflict.state.person.name, '父亲');
  b.resolve('cloud'); await b.sync(); assert.equal(b.read().person.name, '父亲'); assert.equal(b.journal().archives.length, 1);
});
test('冲突后明确保留本机操作，在云端最新版本重新提交', async t => {
  const s = await setup(), a = engine(t, s), b = engine(t, s); await a.sync(); await b.sync(); a.savePerson({ name: '父亲' }); await a.sync(); b.savePerson({ name: '爸爸' }); await assert.rejects(b.sync()); b.resolve('local'); await b.sync(); assert.equal((await s.state()).person.name, '爸爸');
});
test('本地写失败不出现已保存状态、半个操作或丢失旧草稿', async t => {
  const s = await setup(), disk = vault(), e = engine(t, s, disk); await e.sync(); const before = e.journal(); disk.fail = true; assert.throws(() => e.createRecord('text'), { code: 'STORAGE_WRITE' }); disk.fail = false; assert.deepEqual(e.journal(), before);
});
test('Storage 指针切换失败仍能读取旧文件；大快照不写单个 Storage 键', () => {
  const files = new Map(), pointers = new Map(); let fail = false;
  const platform = { env: { USER_DATA_PATH: '/sandbox' }, getStorageSync: k => pointers.get(k), setStorageSync(k, v) { if (fail) throw new Error('quota'); assert.ok(JSON.stringify(v).length < 1000); pointers.set(k, v); }, getFileSystemManager: () => ({ mkdirSync() {}, readFileSync: p => files.get(p), writeFileSync: (p, s) => files.set(p, s), unlinkSync: p => files.delete(p) }) };
  const v = createVault(platform); v.write('person_test', { text: '中'.repeat(600000) }); const before = v.read('person_test'); fail = true; assert.throws(() => v.write('person_test', { text: 'new' }), { code: 'STORAGE_WRITE' }); assert.deepEqual(v.read('person_test'), before); assert.equal(files.size, 1);
});
test('99 节点时并发确认仅一方到 100，另一方重试仍受服务端配额限制', async () => {
  const s = await setup(), seeded = storyState(s.personId, 99), batches = [];
  for (let i = 0; i < 2; i++) { const r = seeded.repo.createRecord('text'), saved = seeded.repo.saveRecord(r.id, { currentText: fixture.text }, true); batches.push(seeded.repo.storeBatch(r.id, saved.inputVersion, saved.currentText, [fixture.events[0]])); }
  await seed(s, seeded.read());
  const operations = batches.map((b, i) => ({ id: 'concurrent_confirm_' + i, method: 'confirmBatch', args: [b.id, false] }));
  const results = await Promise.allSettled(operations.map(operation => s.remote('mutate', { baseRevision: 0, operation })));
  assert.equal(results.filter(x => x.status === 'fulfilled').length, 1); const loser = results.findIndex(x => x.status === 'rejected'); assert.equal(results[loser].reason.code, 'CONFLICT');
  await assert.rejects(s.remote('mutate', { baseRevision: 1, operation: operations[loser] }), { code: 'NODE_LIMIT' }); assert.equal((await s.state()).events.filter(e => e.status === 'confirmed').length, 100);
});
test('录音先校验云环境、路径、文件内容，随后可跨设备转写且结果缓存', async t => {
  const s = await setup(), e = engine(t, s, vault(), s.remote, async (context, op) => {
    const asset = await s.remote('reserveAsset', { uploadId: op.id });
    await assert.rejects(s.remote('finalizeAsset', { assetId: asset.id, fileID: 'cloud://other/' + asset.cloudPath }), { code: 'INVALID_ASSET' });
    const fileID = await s.media.upload(asset.cloudPath, Buffer.from('ID3test-audio'));
    return s.remote('finalizeAsset', { assetId: asset.id, fileID });
  });
  const r = e.createRecord('voice'); e.attachAudio(r.id, '/local/audio.mp3', 1000); await e.sync(); const cloudRecord = e.read().records[0]; assert.match(cloudRecord.audioPath, /^cloud:\/\//); assert.ok(cloudRecord.audioAssetId);
  await s.remote('transcribe', { assetId: cloudRecord.audioAssetId }); await s.remote('transcribe', { assetId: cloudRecord.audioAssetId }); assert.equal(s.calls(), 1);
  s.ai.extractVersion = 'new-extract-policy'; await s.remote('transcribe', { assetId: cloudRecord.audioAssetId }); assert.equal(s.calls(), 1);
  e.applyTranscript(r.id, fixture.text, '/local/audio.mp3', r.inputVersion); await e.sync(); assert.equal((await s.state()).records[0].originalTranscript, fixture.text);
});
test('上传凭证只签发自己的暂存路径，归档原声及已使用迁移目标拒绝写入', async () => {
  const s = await setup(), paths = [];
  s.media.ticket = async path => { paths.push(path); return { cloudPath: path }; };
  const asset = await s.remote('reserveAsset', { uploadId: 'ticket_upload_request' });
  assert.equal((await s.remote('assetUploadTicket', { assetId: asset.id })).cloudPath, asset.cloudPath);
  await assert.rejects(s.call('assetUploadTicket', { assetId: asset.id }, { APPID: 'wx_test', OPENID: 'other' }), { code: 'FORBIDDEN' });
  const fileID = await s.media.upload(asset.cloudPath, Buffer.from('ID3test'));
  await s.remote('finalizeAsset', { assetId: asset.id, fileID });
  await assert.rejects(s.remote('assetUploadTicket', { assetId: asset.id }), { code: 'FORBIDDEN' });
  const imported = await s.remote('importUploadTicket', { requestId: 'ticket_import_request' });
  assert.equal(imported.cloudPath, 'life-imports/' + s.user.id + '/' + s.personId + '/ticket_import_request.json');
  await s.command('createRecord', 'text');
  await assert.rejects(s.remote('importUploadTicket', { requestId: 'ticket_import_request' }), { code: 'IMPORT_TARGET_USED' });
  assert.ok(paths.every(p => !p.startsWith('life-private/') && !p.startsWith('life-backups/')));
  await s.store.set('memberships', id('membership', s.familyId + ':' + s.user.id), { familyId: s.familyId, userId: s.user.id, role: 'viewer' });
  await assert.rejects(s.remote('finalizeAsset', { assetId: asset.id, fileID }), { code: 'FORBIDDEN' });
});
test('云端提取只接收已同步正文，旧版本拒绝，重复请求复用结果', async t => {
  const s = await setup(), e = engine(t, s); const r = e.createRecord('text'), saved = e.saveRecord(r.id, { currentText: fixture.text }, true); await e.sync();
  const data = { recordId: r.id, inputVersion: saved.inputVersion, text: fixture.text };
  await s.remote('extract', data); await s.remote('extract', data); assert.equal(s.calls(), 1);
  s.ai.extractVersion = 'new-extract-policy'; await s.remote('extract', data); assert.equal(s.calls(), 2);
  await assert.rejects(s.remote('extract', { ...data, text: 'tampered' }), { code: 'STALE_INPUT' });
  const key = s.user.id + '_' + new Date().toISOString().slice(0, 10); await s.store.set('usage', key, { calls: 100 }); e.saveRecord(r.id, { currentText: fixture.text + '后来。' }, true); await e.sync(); await assert.rejects(s.remote('extract', { ...data, inputVersion: saved.inputVersion + 1, text: fixture.text + '后来。' }), { code: 'AI_DAILY_LIMIT' });
});
test('历史恢复有版本检查，恢复自身可重试且恢复前版本仍保留', async () => {
  const s = await setup(); await s.command('savePerson', { name: '旧姓名' }); await s.command('savePerson', { name: '新姓名' });
  await assert.rejects(s.remote('restore', { baseRevision: 1, revision: 1, requestId: 'restore_request' }), { code: 'CONFLICT' });
  await s.remote('restore', { baseRevision: 2, revision: 1, requestId: 'restore_request' }); await s.remote('restore', { baseRevision: 2, revision: 1, requestId: 'restore_request' });
  assert.equal((await s.state()).person.name, '旧姓名'); assert.equal((await s.remote('manifest')).manifest.revision, 3); assert.ok((await s.remote('history')).versions.some(x => x.revision === 2));
});
test('独立 gzip 备份能在旧分片损坏后恢复完整来源、节点与人物归属', async () => {
  const s = await setup(), original = storyState(s.personId, 3).read(); await seed(s, original); const { backup } = await s.remote('backup');
  assert.deepEqual(JSON.parse(zlib.gunzipSync(s.files.get(backup.fileID))), original); const head = (await s.service.access(s.user.id, s.personId)).head;
  for (const key of head.chunks) await s.store.remove('chunks', key);
  await s.remote('restore', { baseRevision: 0, backupId: backup.id, requestId: 'backup_restore' }); const restored = await s.state(); assert.equal(restored.events.length, 3); assert.equal(restored.records[0].originalText, fixture.text); assert.equal(restored.events[0].personId, s.personId);
});
test('旧快照导入只写新人物、幂等重试且来源不完整会拒绝', async () => {
  const s = await setup(), state = storyState('person_old_owner', 3).read(), requestId = 'legacy_import_request';
  const fileID = await s.media.upload('life-imports/' + s.user.id + '/' + s.personId + '/' + requestId + '.json', Buffer.from(JSON.stringify({ state, audio: {} })));
  await s.remote('importLegacy', { fileID, requestId }); await s.remote('importLegacy', { fileID, requestId }); assert.equal((await s.state()).records[0].personId, s.personId); assert.equal((await s.remote('manifest')).manifest.revision, 1);
  await assert.rejects(s.remote('importLegacy', { fileID, requestId: 'another_import_request' }), { code: 'IMPORT_TARGET_USED' });
  const s2 = await setup(); state.events[0].recordId = 'record_missing'; const file2 = await s2.media.upload('life-imports/' + s2.user.id + '/' + s2.personId + '/' + requestId + '.json', Buffer.from(JSON.stringify({ state, audio: {} })));
  await assert.rejects(s2.remote('importLegacy', { fileID: file2, requestId }), { code: 'INVALID_SNAPSHOT' }); assert.equal((await s2.remote('manifest')).manifest.revision, 0);
});
test('定时备份游标分批运行，未改变版本不重复上传', async () => { const s = await setup(); await s.service.maintenance(); const size = s.files.size; await s.service.maintenance(); assert.equal(s.files.size, size); assert.equal((await s.remote('backups')).backups.length, 1); });
test('切换微信身份后的旧请求即使新账号有家族权限，也在写入前拒绝', async () => { const s = await setup(), who = { APPID: 'wx_test', OPENID: 'another_owner' }, userId = id('user', who.APPID + ':' + who.OPENID); await s.store.set('memberships', id('membership', s.familyId + ':' + userId), { role: 'owner' }); await assert.rejects(s.call('mutate', { personId: s.personId, expectedUser: s.user.id, baseRevision: 0, operation: { id: 'old_account_op', method: 'createRecord', args: ['text'] } }, who), { code: 'AUTH_CHANGED' }); assert.equal((await s.state()).records.length, 0); });
test('同时提取同一正文只启动一次 AI，等待期间重试不重复计费', async t => { const s = await setup(), e = engine(t, s); const r = e.createRecord('text'), saved = e.saveRecord(r.id, { currentText: fixture.text }, true); await e.sync(); let complete, started; const began = new Promise(resolve => { started = resolve; }); s.ai.extract = async () => { started(); return new Promise(resolve => { complete = () => resolve(fixture.events); }); }; const data = { recordId: r.id, inputVersion: saved.inputVersion, text: fixture.text }; const first = s.remote('extract', data); await began; await assert.rejects(s.remote('extract', data), { code: 'AI_PROCESSING' }); complete(); await first; assert.deepEqual((await s.remote('extract', data)).events, fixture.events); const usage = await s.store.get('usage', s.user.id + '_' + new Date().toISOString().slice(0, 10)); assert.equal(usage.calls, 1); });
test('中文按 UTF-8 分片可还原，单人物大小上限受控', () => { const state = { text: '记忆'.repeat(50000) }; const chunks = pack(state); assert.ok(chunks.every(x => Buffer.byteLength(x.text) <= 40960)); assert.deepEqual(JSON.parse(chunks.map(x => x.text).join('')), state); assert.throws(() => pack({ text: 'x'.repeat(8 * 1024 * 1024) }), { code: 'PERSON_SIZE_LIMIT' }); });
test('云端追问只使用已同步的当前人物对话，忽略客户端伪造材料且同版本缓存', async t => {
  const s = await setup(), e = engine(t, s); let record = e.createGuidedRecord('school');
  e.setGuidedSmart(record.id, true); record = e.appendGuidedAnswer(record.id, '张老师教过我数学。', record.guidance.version); e.saveGuidedDraft(record.id, '这句尚未发送'); await e.sync();
  let calls = 0, received; s.ai.guide = async input => { calls++; received = input; return { question: '你还记得张老师上课时的哪件事？' }; };
  const data = { recordId: record.id, guidanceVersion: record.guidance.version, person: { name: '伪造人物' }, messages: [{ role: 'user', content: '伪造材料' }] };
  const first = await s.remote('guide', data), second = await s.remote('guide', data);
  assert.deepEqual(second, first); assert.equal(calls, 1); assert.equal(received.person.name, '爸爸'); assert.equal(received.messages[1].content, '张老师教过我数学。'); assert.equal(JSON.stringify(received).includes('尚未发送'), false); assert.equal(JSON.stringify(received).includes('伪造'), false);
  const meter = await s.store.get('usage', s.user.id + '_' + new Date().toISOString().slice(0, 10)); assert.equal(meter.calls, 1);
});
test('未开启、只读、越权和过期对话不触发云端 AI，失败结果不缓存', async t => {
  const s = await setup(), e = engine(t, s); const record = e.createGuidedRecord('everyday'); await e.sync(); let calls = 0; s.ai.guide = async () => { calls++; return { question: '' }; };
  const data = { recordId: record.id, guidanceVersion: record.guidance.version };
  await assert.rejects(s.remote('guide', data), { code: 'VALIDATION_ERROR' });
  e.setGuidedSmart(record.id, true); await e.sync();
  await assert.rejects(s.remote('guide', { ...data, guidanceVersion: 999 }), { code: 'STALE_INPUT' });
  const intruder = { APPID: 'wx_test', OPENID: 'intruder' }; await s.call('login', {}, intruder); await assert.rejects(s.call('guide', { ...data, personId: s.personId }, intruder), { code: 'FORBIDDEN' });
  const viewer = { APPID: 'wx_test', OPENID: 'viewer' }, userId = id('user', viewer.APPID + ':' + viewer.OPENID);
  await s.store.set('memberships', id('membership', s.familyId + ':' + userId), { role: 'viewer', familyId: s.familyId, userId }); await assert.rejects(s.call('guide', { ...data, personId: s.personId }, viewer), { code: 'FORBIDDEN' }); assert.equal(calls, 0);
  await assert.rejects(s.remote('guide', data), { code: 'INVALID_AI_OUTPUT' }); await assert.rejects(s.remote('guide', data), { code: 'INVALID_AI_OUTPUT' }); assert.equal(calls, 2);
});
