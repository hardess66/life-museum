const cloud = require('./cloudClient');
const { createVault } = require('./localVault');
const { createSyncEngine } = require('./syncEngine');
const { setRepositoryFactory, uid, KEY } = require('./repository');
let session = null, vault = null;
const engines = new Map(), listeners = new Set();
function emit() { listeners.forEach(listener => { try { listener(); } catch (e) {} }); }
function selectionKey(userId) { return 'life.selection.' + userId; }
function persist() { wx.setStorageSync('life.session.v2', session); if (session) wx.setStorageSync(selectionKey(session.user.id), { familyId: session.familyId, personId: session.personId }); if (vault) vault.setActiveScope(session && session.personId ? 'person_' + session.user.id + '_' + session.personId : null); emit(); }
function initialize() {
  setRepositoryFactory(getRepository);
  vault = createVault(wx);
  session = wx.getStorageSync('life.session.v2') || null;
  vault.setActiveScope(session && session.personId ? 'person_' + session.user.id + '_' + session.personId : null);
  cloud.setExpectedUser(session && session.user.id);
  cloud.setAuthChangedHandler(() => { logout(); wx.reLaunch({ url: '/pages/login/index' }); });
  setRepositoryFactory(getRepository);
}
function snapshot() { return session ? JSON.parse(JSON.stringify(session)) : null; }
function active() {
  if (!session) throw cloud.error('LOGIN_REQUIRED', '请先登录');
  const family = session.families.find(x => x.id === session.familyId), person = family && family.people.find(x => x.id === session.personId);
  if (!family || !person) throw cloud.error('PERSON_REQUIRED', '请先选择家族成员');
  return { userId: session.user.id, familyId: family.id, personId: person.id, person: person.person || { id: person.id, name: person.name, birthYear: person.birthYear, bio: '' } };
}
async function prepareAudio(context, op, path) {
  if (!session || context.userId && session.user.id !== context.userId) throw cloud.error('AUTH_CHANGED', '账号已变化，原声保留在原账号待同步资料中');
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
  if (!vault) throw cloud.error('STORAGE_READ', '无法初始化本机存储，请检查设备空间后重新打开');
  const remote = async (action, data) => { if (!session || session.user.id !== context.userId) throw cloud.error('AUTH_CHANGED', '账号已变化，原账号资料仍保留'); const result = await cloud.call(action, data); if (!session || session.user.id !== context.userId) throw cloud.error('AUTH_CHANGED', '账号已变化，请重新同步'); return result; };
  if (!engines.has(key)) engines.set(key, createSyncEngine({ context, vault, remote, prepareAudio, onAudioSynced: (fileID, path, userId) => require('./media').registerOriginal(fileID, path, userId), onChange: emit }));
  return engines.get(key);
}
function getRepository() { return forContext(active()); }
async function login() {
  engines.forEach(engine => engine.dispose());
  const data = await cloud.call('login'), selected = wx.getStorageSync(selectionKey(data.user.id)) || {};
  session = { ...data, familyId: selected.familyId || null, personId: selected.personId || null };
  cloud.setExpectedUser(data.user.id);
  if (!session.families.some(f => f.id === session.familyId)) { session.familyId = session.families[0] && session.families[0].id || null; session.personId = null; }
  persist(); return snapshot();
}
async function refresh() {
  if (!session) return;
  const userId = session.user.id, data = await cloud.call('catalog');
  if (!session || session.user.id !== userId) return;
  session.families = data.families; persist(); return snapshot();
}
async function createFamily(name, requestId) {
  const data = await cloud.call('createFamily', { name, requestId: requestId || uid('request') });
  session.families = data.families; session.familyId = data.familyId; session.personId = null; persist(); return data.familyId;
}
async function createPerson(person, requestId, familyId) {
  const data = await cloud.call('createPerson', { person, familyId: familyId || session.familyId, requestId: requestId || uid('request') });
  session.families = data.families; persist(); return data.personId;
}
async function select(familyId, personId) {
  const family = session && session.families.find(x => x.id === familyId), person = family && family.people.find(x => x.id === personId);
  if (!person) throw cloud.error('PERSON_REQUIRED', '人物不存在，请刷新家族');
  const context = { userId: session.user.id, familyId, personId, person: person.person || { id: personId, name: person.name, birthYear: person.birthYear, bio: '' } };
  const engine = forContext(context);
  try { await engine.sync(); } catch (e) { if (['AUTH_CHANGED', 'FORBIDDEN', 'LOGIN_REQUIRED'].includes(e.code) || !vault.read('person_' + context.userId + '_' + personId)) throw e; }
  session.familyId = familyId; session.personId = personId; persist(); return engine.read();
}
async function syncAll() {
  if (!session) return;
  const current = snapshot();
  const errors = [];
  for (const family of current.families) for (const person of family.people) {
    const context = { userId: current.user.id, familyId: family.id, personId: person.id, person: person.person || person };
    const key = 'person_' + current.user.id + '_' + person.id;
    try { if (vault.read(key) || person.id === current.personId) await forContext(context).sync(); }
    catch (e) { if (e.code === 'AUTH_CHANGED') throw e; errors.push(person.name + '：' + e.message); }
  }
  try { await refresh(); } catch (e) { if (e.code === 'AUTH_CHANGED') throw e; errors.push(e.message); }
  if (errors.length) throw cloud.error('SYNC_PARTIAL', errors.join('\n'));
}
function logout() { engines.forEach(engine => engine.dispose()); session = null; if (vault) vault.setActiveScope(null); cloud.setExpectedUser(null); wx.removeStorageSync('life.session.v2'); emit(); }
function legacy() { const old = wx.getStorageSync(KEY); return old && old.person ? old : null; }
module.exports = { initialize, snapshot, active, getRepository, forContext, login, refresh, createFamily, createPerson, select, syncAll, logout, legacy, prepareAudio, getVault: () => vault, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); } };
