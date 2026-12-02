const { storyEdit, canContribute, canDeleteContribution } = require('./contribution');
const cloud = require('./cloudClient');
const { createVault } = require('./localVault');
const { createSyncEngine } = require('./syncEngine');
const { setRepositoryFactory, uid, KEY } = require('./repository');
let session = null, vault = null, initialized = false;
let verified = false, loginRequest = null, authEpoch = 0;
const engines = new Map(), listeners = new Set();
const repositoryViews = new WeakMap();
// 登录流程升级后重新验证微信身份，避免沿用旧测试包的登录状态。
const SESSION_VERSION = 3;
function emit() { listeners.forEach(listener => listener()); }
function selectionKey(userId) { return 'life.selection.' + userId; }
function persist() { wx.setStorageSync('life.session.v2', session); if (session) wx.setStorageSync(selectionKey(session.user.id), { familyId: session.familyId, personId: session.personId }); if (vault) vault.setActiveScope(session && session.personId ? 'person_' + session.user.id + '_' + session.personId : null); emit(); }
function initialize() {
  if (initialized) return;
  setRepositoryFactory(getRepository);
  vault = createVault(wx);
  const cached = wx.getStorageSync('life.session.v2') || null;
  const valid = cached && cached.version === SESSION_VERSION && cached.user;
  if (cached && !valid) wx.removeStorageSync('life.session.v2');
  session = valid ? cached : null;
  vault.setActiveScope(session && session.personId ? 'person_' + session.user.id + '_' + session.personId : null);
  cloud.setExpectedUser(null);
  cloud.setAuthChangedHandler(() => { logout(); wx.reLaunch({ url: '/pages/login/index' }); });
  initialized = true;
}
function snapshot() { return verified && session ? JSON.parse(JSON.stringify(session)) : null; }
function permissionForContext(context) {
  const family = session && session.families.find(f => f.id === context.familyId);
  const person = family && family.people.find(p => p.id === context.personId);
  return person && (person.permission || (family.role === 'owner' ? 'owner' : 'none')) || 'none';
}
function active() {
  if (!verified || !session) throw cloud.error('LOGIN_REQUIRED', '请先通过微信验证身份');
  const family = session.families.find(x => x.id === session.familyId), person = family && family.people.find(x => x.id === session.personId);
  if (!family || !person) throw cloud.error('PERSON_REQUIRED', '请先选择家族成员');
  const permission = permissionForContext({ familyId: family.id, personId: person.id });
  if (permission === 'none') throw cloud.error('FORBIDDEN', '尚未获得这位家人的记忆权限');
  return { permission, userId: session.user.id, familyId: family.id, personId: person.id, person: person.person || { id: person.id, name: person.name, birthYear: person.birthYear, bio: '' } };
}
async function prepareAudio(context, op, path) {
  const reserved = await cloud.call('reserveAsset', { personId: context.personId, uploadId: op.id });
  if (reserved.status === 'ready') return reserved;
  cloud.init();
  let uploaded;
  try { const ticket = await cloud.call('assetUploadTicket', { assetId: reserved.id }); uploaded = await require('./cloudUpload').upload(ticket, path); }
  catch (e) { throw cloud.error('UPLOAD_FAILED', '原声上传失败，原文件仍保留，请检查网络与上传域名配置后重试'); }
  return cloud.call('finalizeAsset', { assetId: reserved.id, fileID: uploaded.fileID });
}
function forContext(context) {
  const key = context.userId + ':' + context.personId;
  const remote = async (action, data) => { if (permissionForContext(context) === 'none') throw cloud.error('FORBIDDEN', '记忆权限已失效'); return cloud.call(action, data); };
  if (!engines.has(key)) {
    // 他人授权的档案只保留在当前会话内，重新进入需联网核验权限。
    context = { ...context, permission: permissionForContext(context) };
    const shared = context.permission !== 'owner', memory = new Map();
    const scopedVault = shared ? { read: k => memory.get(k) || null, write: (k, v) => memory.set(k, JSON.parse(JSON.stringify(v))) } : vault;
    engines.set(key, createSyncEngine({ context, vault: scopedVault, remote, prepareAudio, onAudioSynced: (fileID, path, userId) => require('./media').registerOriginal(fileID, path, userId), onChange: emit }));
  }
  const engine = engines.get(key);
  // 编辑页用仓库引用判断会话是否变化；同一引擎复用外观，操作时仍实时校验权限。
  if (repositoryViews.has(engine)) return repositoryViews.get(engine);
  const wrapped = {};
  for (const [name, value] of Object.entries(engine)) wrapped[name] = typeof value !== 'function' ? value : (...args) => {
    const permission = permissionForContext(context);
    if (!verified || !session || session.user.id !== context.userId || permission === 'none' || engines.get(key) !== engine) throw cloud.error('FORBIDDEN', '记忆权限已失效，请重新选择家人');
    const method = name === 'commit' ? args[0] : name, input = name === 'commit' ? args.slice(1) : args;
    const person = session.families.find(f => f.id === context.familyId).people.find(p => p.id === context.personId);
    const own = [...(person.ownRecordIds || []), ...(engine.contributedIds || [])];
    const editingStory = storyEdit(method, input, method === 'confirmBatch' ? engine.read() : null);
    const personalInterview = permission === 'contribute' && canManageStory(context) &&
      (method === 'confirmBatch' && engine.read().batches.some(b => b.id === input[0] && own.includes(b.recordId)) ||
       method === 'setInterviewStage' && input[1] === 'completed' && own.includes(input[0]));
    if (editingStory && !canManageStory(context)) throw cloud.error('FORBIDDEN', '只有故事本人可以修改或补充照片');
    if (permission === 'view' && !editingStory && !['read', 'sync', 'status', 'journal', 'dispose'].includes(name)) throw cloud.error('FORBIDDEN', '当前只有查看权限，请联系档案所有者授权协作');
    if (permission === 'contribute' && !editingStory && !personalInterview) {
      if (!['read', 'sync', 'status', 'journal', 'dispose', 'resolve'].includes(name) && !(method === 'deleteRecord' ? canDeleteContribution(engine.read(), input[0], own) : canContribute(engine.read(), method, input, own))) throw cloud.error('FORBIDDEN', '只能新增记录或修改自己未入馆的记录');
    }
    const result = value(...args);
    if (['createRecord', 'createGuidedRecord'].includes(name) && result && result.id) engine.contributedIds = [...(engine.contributedIds || []), result.id];
    return result;
  };
  repositoryViews.set(engine, wrapped);
  return wrapped;
}
function canDeleteRecord(recordId) {
  try {
    const context = active(); if (context.permission === 'owner') return true;
    if (context.permission !== 'contribute') return false;
    const person = session.families.find(f => f.id === context.familyId).people.find(p => p.id === context.personId);
    const engine = engines.get(context.userId + ':' + context.personId);
    return !!engine && canDeleteContribution(engine.read(), recordId, [...(person.ownRecordIds || []), ...(engine.contributedIds || [])]);
  } catch (e) { return false; }
}
function canManageStory(context = active()) {
  const family = session && session.families.find(f => f.id === context.familyId);
  const person = family && family.people.find(p => p.id === context.personId);
  return !!person && person.permission !== 'none' && (person.isSelf || (!person.claimed && person.permission === 'owner'));
}
function canEditRecord(recordId) {
  try {
    const context = active(); if (context.permission === 'owner') return true;
    if (context.permission !== 'contribute') return false;
    const person = session.families.find(f => f.id === context.familyId).people.find(p => p.id === context.personId);
    const engine = engines.get(context.userId + ':' + context.personId);
    return !!engine && canContribute(engine.read(), 'saveRecord', [recordId], [...(person.ownRecordIds || []), ...(engine.contributedIds || [])]);
  } catch (e) { return false; }
}
function personContext(personId) {
  const context = active(), family = session.families.find(f => f.id === context.familyId);
  const person = family.people.find(p => p.id === personId && p.permission !== 'none');
  if (!person) throw cloud.error('FORBIDDEN', '这份档案暂不可查看');
  return { ...context, personId: person.id, permission: person.permission, person: person.person || person };
}
function getRepository() { return forContext(active()); }
function login(phoneCode) {
  if (loginRequest) return loginRequest;
  const epoch = authEpoch;
  const request = performLogin(epoch, phoneCode).finally(() => { if (loginRequest === request) loginRequest = null; });
  loginRequest = request;
  return request;
}
async function performLogin(epoch, phoneCode) {
  initialize();
  verified = false;
  engines.forEach(engine => engine.dispose()); engines.clear();
  const data = await cloud.call('login', phoneCode ? { phoneCode } : {});
  if (epoch !== authEpoch) throw cloud.error('AUTH_CHANGED', '登录已取消，请重新登录');
  if (!data || !data.user || !data.user.phoneVerified) throw cloud.error('INVALID_RESPONSE', '手机号未完成验证，请重新登录');
  const selected = wx.getStorageSync(selectionKey(data.user.id)) || {};
  session = { ...data, version: SESSION_VERSION, familyId: selected.familyId || null, personId: selected.personId || null };
  if (!session.families.some(f => f.id === session.familyId)) { session.familyId = session.families[0] && session.families[0].id || null; session.personId = null; }
  const family = session.families.find(f => f.id === session.familyId);
  if (!family || !family.people.some(p => p.id === session.personId && p.permission !== 'none')) session.personId = null;
  persist();
  cloud.setExpectedUser(data.user.id);
  verified = true;
  return snapshot();
}
async function refresh() {
  if (!verified || !session) return;
  const data = await cloud.call('catalog');
  if (!session) return;
  session.user = data.user; session.families = data.families;
  for (const [key, engine] of engines) { if (permissionForContext(engine.context) === 'none' || (engine.context.permission === 'owner') !== (permissionForContext(engine.context) === 'owner')) { engine.dispose(); engines.delete(key); } }
  const family = session.families.find(f => f.id === session.familyId);
  if (!family) { session.familyId = null; session.personId = null; }
  else if (!family.people.some(p => p.id === session.personId && p.permission !== 'none')) session.personId = null;
  persist(); return snapshot();
}
async function completeOnboarding(input) {
  if (!verified || !session) throw cloud.error('LOGIN_REQUIRED', '请先通过微信登录');
  const data = await cloud.call('completeOnboarding', input);
  session.user = data.user; session.families = data.families;
  session.familyId = data.familyId; session.personId = null;
  persist();
  await select(data.familyId, data.personId);
  return snapshot();
}
async function createFamily(name, requestId) {
  const data = await cloud.call('createFamily', { name, requestId: requestId || uid('request') });
  session.families = data.families; session.familyId = data.familyId; session.personId = null; persist(); return data.familyId;
}
async function createPerson(person, requestId, familyId, relation) {
  const data = await cloud.call('createPerson', { person, relation, familyId: familyId || session.familyId, requestId: requestId || uid('request') });
  session.families = data.families; persist(); return data.personId;
}
async function setRelation(input) {
  const data = await cloud.call('setRelation', input);
  session.families = data.families; persist();
}
async function select(familyId, personId) {
  if (!verified) throw cloud.error('LOGIN_REQUIRED', '请先通过微信验证身份');
  await refresh();
  const family = session && session.families.find(x => x.id === familyId), person = family && family.people.find(x => x.id === personId);
  if (person && person.permission === 'none') throw cloud.error('FORBIDDEN', '只能查看人物关系，记忆需要档案所有者授权');
  if (!person) throw cloud.error('PERSON_REQUIRED', '人物不存在，请刷新家族');
  const context = { userId: session.user.id, familyId, personId, person: person.person || { id: personId, name: person.name, birthYear: person.birthYear, bio: '' } };
  const engine = forContext(context);
  try { await engine.sync(); } catch (e) { if (person.permission !== 'owner' || ['AUTH_CHANGED', 'FORBIDDEN', 'LOGIN_REQUIRED'].includes(e.code) || !vault.read('person_' + context.userId + '_' + personId)) throw e; }
  session.familyId = familyId; session.personId = personId; persist(); return engine.read();
}
async function syncAll() {
  if (!verified || !session) return;
  await refresh();
  const current = snapshot();
  const errors = [];
  for (const family of current.families) for (const person of family.people.filter(p => p.permission !== 'none')) {
    const context = { userId: current.user.id, familyId: family.id, personId: person.id, person: person.person || person };
    const key = 'person_' + current.user.id + '_' + person.id;
    try { if (vault.read(key) || person.id === current.personId) await forContext(context).sync(); }
    catch (e) { if (e.code === 'AUTH_CHANGED') throw e; errors.push(person.name + '：' + e.message); }
  }
  try { await refresh(); } catch (e) { if (e.code === 'AUTH_CHANGED') throw e; errors.push(e.message); }
  if (errors.length) throw cloud.error('SYNC_PARTIAL', errors.join('\n'));
}
async function acceptInvite(token, name) {
  const data = await cloud.call('acceptInvite', { token, name });
  session.families = data.families; session.user = data.user; if (!data.pending) { session.familyId = data.familyId; session.personId = null; } persist();
  if (data.personId && data.families.some(f => f.id === data.familyId && f.people.some(p => p.id === data.personId && p.permission !== 'none'))) await select(data.familyId, data.personId);
  return data;
}
function logout() { authEpoch++; loginRequest = null; verified = false; engines.forEach(engine => engine.dispose()); engines.clear(); session = null; if (vault) vault.setActiveScope(null); cloud.setExpectedUser(null); wx.removeStorageSync('life.session.v2'); emit(); }
function legacy() { const old = wx.getStorageSync(KEY); return old && old.person ? old : null; }
module.exports = { personContext, canManageStory, canDeleteRecord, canEditRecord, initialize, snapshot, active, getRepository, forContext, login, refresh, completeOnboarding, createFamily, createPerson, setRelation, acceptInvite, select, syncAll, logout, legacy, prepareAudio, getVault: () => vault, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); } };
