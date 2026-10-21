const test = require('node:test');
const assert = require('node:assert/strict');
const { applyOperation } = require('../miniprogram/services/operations');
const { initial } = require('../miniprogram/services/repository');
const { createVault } = require('../miniprogram/services/localVault');
const copy = x => x === undefined ? undefined : JSON.parse(JSON.stringify(x));
function platform() {
  const pointers = new Map(), files = new Map(), states = new Map(); let identity = 'user_first';
  const person = { id: 'person_current', name: '爸爸', birthYear: 1958, bio: '' }, families = [{ id: 'family_current', name: '测试家族', people: [{ id: person.id, person, name: person.name }] }];
  const wx = { env: { USER_DATA_PATH: '/sandbox' }, getStorageSync: k => copy(pointers.get(k)) || '', setStorageSync: (k, v) => pointers.set(k, copy(v)), removeStorageSync: k => pointers.delete(k), getFileSystemManager: () => ({ mkdirSync() {}, writeFileSync: (p, data) => files.set(p, { data, size: data.length }), readFileSync(p) { if (!files.has(p)) throw new Error('missing'); return files.get(p).data; }, unlinkSync: p => files.delete(p), accessSync(p) { if (!files.has(p)) throw new Error('missing'); }, statSync: p => ({ size: files.get(p).size }) }), showToast() {}, reLaunch(o) { this.route = o.url; }, switchTab(o) { this.route = o.url; }, navigateTo(o) { this.route = o.url; }, cloud: { init() {}, async callFunction({ data }) {
    if (data.action !== 'login' && data.expectedUser && data.expectedUser !== identity) return { result: { ok: false, userId: identity, error: { code: 'AUTH_CHANGED', message: '账号变化' } } };
    const key = identity + ':' + (data.personId || person.id); if (!states.has(key)) states.set(key, { revision: 0, state: { ...initial(), person } }); const item = states.get(key);
    const manifest = () => ({ personId: person.id, person, familyId: 'family_current', revision: item.revision, chunks: item.revision ? [person.id + '_chunk'] : [] });
    let result;
    if (data.action === 'login' || data.action === 'catalog') result = { user: { id: identity }, families };
    else if (data.action === 'manifest') result = { manifest: manifest() };
    else if (data.action === 'mutate') { assert.equal(item.revision, data.baseRevision); item.state = applyOperation(item.state, data.operation).state; item.revision++; result = { manifest: manifest(), appliedRevision: item.revision }; }
    else if (data.action === 'chunks') result = { chunks: [{ id: person.id + '_chunk', text: JSON.stringify(item.state) }] };
    else throw new Error('unexpected ' + data.action);
    return { result: { ok: true, userId: identity, data: result } };
  } } };
  return { wx, files, pointers, changeUser: value => { identity = value; } };
}
function setup(t, initialize = true) {
  for (const name of ['account', 'cloudClient', 'media']) delete require.cache[require.resolve('../miniprogram/services/' + name)];
  const config = require('../miniprogram/config'), oldEnv = config.CLOUD_ENV_ID; config.CLOUD_ENV_ID = 'test_environment';
  const p = platform(); p.wx.pageScrollTo = () => {}; global.wx = p.wx; const account = require('../miniprogram/services/account'); if (initialize) account.initialize();
  t.after(() => { account.logout(); config.CLOUD_ENV_ID = oldEnv; delete global.wx; delete global.Page; });
  return { ...p, account };
}
function page(name) { let definition; global.Page = p => { definition = p; }; const path = require.resolve('../miniprogram/pages/' + name + '/index'); delete require.cache[path]; require(path); return { ...definition, data: copy(definition.data || {}), setData(patch) { Object.assign(this.data, patch); } }; }
test('未登录的仓库与家族页面均禁止匿名读写', t => { const { account, wx } = setup(t); assert.throws(() => account.getRepository(), { code: 'LOGIN_REQUIRED' }); const p = page('family'); p.onShow(); assert.equal(wx.route, '/pages/login/index'); });
test('登录页使用微信云身份，首次登录进入家族选择', async t => { const { account, wx } = setup(t), p = page('login'); await p.login(); assert.equal(account.snapshot().user.id, 'user_first'); assert.equal(wx.route, '/pages/family/index'); assert.equal(p.data.busy, false); assert.equal(p.data.error, ''); });

test('启动时文件系统暂不可用，点击登录重试初始化并可读取人物', async t => {
  const { account, wx } = setup(t, false), fs = wx.getFileSystemManager;
  wx.getFileSystemManager = () => { throw new Error('not ready'); };
  assert.throws(() => account.initialize(), { code: 'STORAGE_UNAVAILABLE' });
  const p = page('login'); await p.login();
  assert.match(p.data.error, /本机文件存储暂不可用/); assert.equal(account.snapshot(), null);
  wx.getFileSystemManager = fs;
  await p.login(); assert.equal(p.data.error, '');
  await account.select('family_current', 'person_current');
  assert.equal(account.getRepository().read().person.id, 'person_current');
});

test('未执行启动初始化也能一键登录，损坏的登录缓存不会阻断登录', async t => {
  const { account, pointers } = setup(t, false);
  pointers.set('life.session.v2', { user: null, personId: 'old' });
  await account.login(); assert.equal(account.snapshot().user.id, 'user_first');
  await account.select('family_current', 'person_current');
  assert.ok(account.getVault());
});

test('登录状态保存失败不残留半登录状态，恢复存储后可重试', async t => {
  const { account, wx } = setup(t), write = wx.setStorageSync, p = page('login');
  wx.setStorageSync = () => { throw new Error('disk full'); };
  await p.login(); assert.match(p.data.error, /登录状态未保存/);
  assert.equal(account.snapshot(), null); assert.equal(wx.route, undefined);
  wx.setStorageSync = write;
  await p.login(); assert.equal(p.data.error, ''); assert.equal(wx.route, '/pages/family/index');
});

test('上次选择的人物已删除时，重新登录进入家族选择', async t => {
  const { wx, pointers, account } = setup(t);
  pointers.set('life.selection.user_first', { familyId: 'family_current', personId: 'deleted_person' });
  await page('login').login(); assert.equal(account.snapshot().personId, null);
  assert.equal(wx.route, '/pages/family/index');
});

test('升级后丢弃旧包登录状态，首次登录从云端空目录开始', async t => {
  const { account, pointers, wx } = setup(t, false);
  pointers.set('life.session.v2', {user:{id:'old_user'},families:[{id:'old_family',people:[]}],familyId:'old_family',personId:'old_person'});
  account.initialize(); assert.equal(account.snapshot(), null); assert.equal(pointers.has('life.session.v2'), false);
  wx.cloud.callFunction = async () => ({result:{ok:true,userId:'new_user',data:{user:{id:'new_user'},families:[]}}});
  const p = page('login'); await p.login();
  assert.equal(p.data.error, ''); assert.equal(wx.route, '/pages/register/index');
  assert.deepEqual(account.snapshot().families, []); assert.equal(account.snapshot().personId, null);
  assert.equal(account.snapshot().version, 3);
});

test('空账号真实客户端→云端业务：注册、选中人物、记录、退出重登完整闭环', async t => {
  const { account, wx } = setup(t);
  const documents = new Map(), store = {
    async get(c, k) { return copy(documents.get(c + ':' + k)) || null; },
    async set(c, k, v) { documents.set(c + ':' + k, copy(v)); }
  };
  store.transaction = work => work(store);
  const { createService, id } = require('../cloudfunctions/lifeMuseum/service');
  const service = createService(store, {}, {}), context = {APPID:'wx_test',OPENID:'new_person'}, userId = id('user', 'wx_test:new_person');
  let loseResponse = true;
  wx.cloud.callFunction = async ({data}) => {
    try {
      const result = await service.handle(context, data);
      if (data.action === 'completeOnboarding' && loseResponse) { loseResponse = false; throw new Error('connection lost after commit'); }
      return {result:{ok:true,userId,data:result}};
    } catch (e) { if (!e.code) throw e; return {result:{ok:false,userId,error:{code:e.code,message:e.message}}}; }
  };
  await page('login').login(); assert.equal(wx.route, '/pages/register/index');
  await page('family').onShow(); assert.equal(wx.route, '/pages/register/index');
  const family = page('register');
  family.render = () => { throw new Error('framework-owned render'); };
  await family.onShow(); assert.equal(family.data.error, '');
  await family.register({detail:{value:{nickname:'小林',familyName:'我们的家',personName:'妈妈',birthYear:'1968'}}});
  assert.match(family.data.error, /云服务连接失败/); assert.equal(family.data.personName, '妈妈'); assert.equal(family.data.onboardingBusy, false);
  await family.register(); assert.equal(family.data.error, ''); assert.equal(wx.route, '/pages/life/index');
  assert.equal(account.snapshot().families.length, 1); assert.equal(account.snapshot().families[0].people.length, 1);
  const personId = account.active().personId, repo = account.getRepository(), record = repo.createRecord('text');
  repo.saveRecord(record.id, {currentText:'妈妈教我做饭。'}, true); await repo.sync();
  account.logout(); await page('login').login();
  assert.equal(wx.route, '/pages/life/index'); assert.equal(account.active().personId, personId);
  assert.equal(account.getRepository().read().records[0].currentText, '妈妈教我做饭。');
});

test('新用户表单校验失败保留输入，旧资料读取异常不阻断家族显示', async t => {
  const { account, wx } = setup(t); await account.login();
  const read = wx.getStorageSync; wx.getStorageSync = key => { if (key === require('../miniprogram/services/repository').KEY) throw new Error('legacy broken'); return read(key); };
  const p = page('family'); await p.onShow(); assert.equal(p.data.families.length, 1); assert.equal(p.data.error, '');
  await p.register({detail:{value:{nickname:'昵称',familyName:'家族',personName:''}}});
  assert.match(p.data.error, /故事主人/); assert.equal(p.data.nickname, '昵称'); assert.equal(p.data.onboardingBusy, false);
});
test('环境 ID 错误或函数未部署时明确提示，登录失败不创建本机匿名账号', async t => {
  const { account, wx } = setup(t), p = page('login');
  wx.cloud.callFunction = async () => { throw { errMsg: '[100003] Env Not Exists' }; };
  await p.login(); assert.match(p.data.error, /完整环境 ID/); assert.equal(account.snapshot(), null); assert.equal(p.data.busy, false);
  wx.cloud.callFunction = async () => { throw { errMsg: 'FunctionName parameter could not be found. FUNCTION_NOT_FOUND' }; };
  await p.login(); assert.match(p.data.error, /尚未部署 lifeMuseum/); assert.equal(account.snapshot(), null); assert.equal(p.data.busy, false);
});
test('人物选择与文字保存通过真实同步引擎执行，按钮选择不同输入页', async t => { const { account, wx } = setup(t); await account.login(); await account.select('family_current', 'person_current'); const p = page('life'); p.reload(); p.write(); assert.equal(wx.route, '/pages/editor/index'); page('life').speak(); assert.equal(wx.route, '/pages/voice/index'); const repo = account.getRepository(), r = repo.createRecord('text'); repo.saveRecord(r.id, { currentText: '我的第一件往事。' }, true); await repo.sync(); assert.equal(repo.status().pending, 0); assert.match(repo.status().label, /云端/); });
test('微信身份变化会中止旧账号同步，重新登录后不暴露旧账号草稿', async t => { const { account, changeUser } = setup(t); await account.login(); await account.select('family_current', 'person_current'); const old = account.getRepository(); old.createRecord('text'); changeUser('user_second'); await assert.rejects(old.sync(), { code: 'AUTH_CHANGED' }); await account.login(); await account.select('family_current', 'person_current'); assert.equal(account.getRepository().read().records.length, 0); await assert.rejects(old.sync(), { code: 'AUTH_CHANGED' }); assert.equal(old.journal().operations.length, 1); });
test('已同步人物缓存受容量管理，当前人物和未同步修改不会被淘汰', () => {
  const { wx } = platform(), v = createVault(wx, { maxBytes: 400 }); const clean = { lastSyncAt: 1, operations: [], text: 'x'.repeat(60) };
  v.write('person_old', clean); v.setActiveScope('person_current'); v.write('person_current', clean); assert.equal(v.read('person_old'), null); assert.ok(v.read('person_current'));
  v.write('person_pending', { ...clean, operations: [{ id: 'pending' }] }); v.write('person_new', clean); assert.ok(v.read('person_pending')); assert.ok(v.read('person_current'));
});
test('已上传原声缓存遵循 50MB 预算，未上传原声不在淘汰名单', async t => {
  const { account, files, pointers } = setup(t); await account.login(); const media = require('../miniprogram/services/media');
  files.set('/old.mp3', { size: 30 * 1024 * 1024 }); files.set('/new.mp3', { size: 30 * 1024 * 1024 }); files.set('/pending.mp3', { size: 30 * 1024 * 1024 });
  media.registerOriginal('cloud://test/old.mp3', '/old.mp3', 'user_first'); media.registerOriginal('cloud://test/new.mp3', '/new.mp3', 'user_first'); assert.equal(files.has('/old.mp3'), false); assert.ok(files.has('/new.mp3')); assert.ok(files.has('/pending.mp3')); assert.equal(Object.keys(pointers.get('life.media.user_first')).length, 1);
});
test('签名上传保留二进制、仅成功状态可提交，失败仍保留本机原件', async t => {
  const { wx, files } = setup(t);
  const binary = new Uint8Array([73, 68, 51, 255, 0]).buffer;
  files.set('/voice.mp3', { data: binary, size: binary.byteLength });
  const ticket = { url: 'https://bucket.test/voice.mp3', token: 'temporary-token', authorization: 'path-signature', cosFileID: 'meta', fileID: 'cloud://test/voice.mp3' };
  wx.request = options => { assert.equal(options.method, 'PUT'); assert.equal(options.data, binary); assert.equal(options.header.Authorization, ticket.authorization); options.success({ statusCode: 200 }); };
  const { upload } = require('../miniprogram/services/cloudUpload');
  assert.equal((await upload(ticket, '/voice.mp3')).fileID, ticket.fileID);
  wx.request = options => options.success({ statusCode: 403 });
  await assert.rejects(upload(ticket, '/voice.mp3'), { code: 'UPLOAD_FAILED' });
  assert.ok(files.has('/voice.mp3'));
});
