const { removeRecords } = require('./recordDeletion');
const { initial, uid } = require('./repository');
const { METHODS, applyOperation, clone, failure } = require('./operations');
function createSyncEngine({ context, vault, remote, prepareAudio, onAudioSynced = () => {}, onChange = () => {} }) {
  const scope = 'person_' + context.userId + '_' + context.personId;
  let deleting = false;
  let running = null, timer = null, lastError = '', lastCheckedAt = 0;
  const empty = () => { const state = Object.assign(initial(), { person: clone(context.person) }); return { revision: 0, baseState: state, state: clone(state), operations: [], localAudio: {}, archives: [], lastSyncAt: null, conflict: null }; };
  const load = () => vault.read(scope) || empty();
  const save = value => { vault.write(scope, value); onChange(); };
  function replay(base, operations) { return operations.reduce((state, op) => applyOperation(state, op).state, clone(base)); }
  function read() { return clone(load().state); }
  function schedule() { clearTimeout(timer); timer = setTimeout(() => sync().catch(() => {}), 2200); }
  function invoke(method, args) {
    if (deleting) failure('DELETE_PENDING', '正在删除记录，请稍候');
    const value = load();
    if (method === 'applyTranscript') { const record = value.state.records.find(x => x.id === args[0]); if (record && value.localAudio[args[0]] === args[2]) args[2] = record.audioPath; }
    const operation = { id: uid('op'), method, args: clone(args) };
    const applied = applyOperation(value.state, operation);
    value.state = applied.state; value.operations.push(operation);
    if (method === 'attachAudio' && !String(args[1]).startsWith('cloud://')) value.localAudio[args[0]] = args[1];
    save(value); schedule(); return applied.result;
  }
  function purgeLocal(ids) {
    if (!ids || !ids.length) return;
    const removed = new Set(ids), paths = new Set(), files = new Set(), visited = new Set(), updates = [];
    function scrub(target) {
      if (visited.has(target)) return; visited.add(target);
      const value = vault.read(target); if (!value) return;
      for (const state of [value.state, value.baseState, value.conflict && value.conflict.state].filter(Boolean)) {
        for (const r of state.records) if (removed.has(r.id) && r.audioPath) (String(r.audioPath).startsWith('cloud://') ? files : paths).add(r.audioPath);
        removeRecords(state, ids);
      }
      value.operations = (value.operations || []).filter(op => !ids.some(id => JSON.stringify(op.args).includes(id)));
      for (const id of ids) { if (value.localAudio && value.localAudio[id]) { paths.add(value.localAudio[id]); delete value.localAudio[id]; } }
      updates.push([target, value]);
      for (const archive of value.archives || []) scrub(archive.scope);
    }
    scrub(scope);
    require('./media').forget([...files], [...paths], context.userId);
    for (const [target, value] of updates) vault.write(target, value);
  }
  async function download(manifest) {
    purgeLocal(manifest.deletedRecords);
    if (!manifest.chunks.length) return Object.assign(initial(), { person: clone(manifest.person) });
    let text = '';
    for (let i = 0; i < manifest.chunks.length; i += 8) {
      const ids = manifest.chunks.slice(i, i + 8), result = await remote('chunks', { personId: context.personId, ids });
      for (const key of ids) { const part = result.chunks.find(x => x.id === key); if (!part) failure('INVALID_RESPONSE', '云端材料不完整，本机资料仍保留'); text += part.text; }
    }
    const state = JSON.parse(text);
    if (!state.person || state.person.id !== context.personId || state.schemaVersion !== 1) failure('INVALID_RESPONSE', '云端人物资料不匹配');
    return state;
  }
  async function markConflict(message) {
    const { manifest } = await remote('manifest', { personId: context.personId }), state = await download(manifest);
    const value = load();
    if (!value.operations.length) { Object.assign(value, { revision: manifest.revision, state, baseState: clone(state), conflict: null, lastSyncAt: Date.now() }); }
    else value.conflict = { revision: manifest.revision, state, message, at: Date.now() };
    save(value);
  }
  async function run() {
    clearTimeout(timer); lastError = ''; onChange();
    if (load().conflict) failure('CONFLICT', '本机和云端都有修改，请先在同步页面处理冲突');
    while (load().operations.length) {
      let value = load(), op = value.operations[0];
      if (op.method === 'attachAudio' && !String(op.args[1]).startsWith('cloud://')) {
        const asset = await prepareAudio(context, op, value.localAudio[op.args[0]] || op.args[1]);
        value = load();
        if (value.operations[0].id !== op.id) failure('SYNC_CHANGED', '同步队列已变化，请重试');
        op = Object.assign({}, op, { args: [op.args[0], asset.fileID, op.args[2], asset.id] });
        value.operations[0] = op;
        value.operations = value.operations.map(pending => pending.method === 'applyTranscript' && pending.args[0] === op.args[0] && pending.args[2] === value.localAudio[op.args[0]] ? { ...pending, args: [pending.args[0], pending.args[1], asset.fileID, pending.args[3]] } : pending);
        value.state = replay(value.baseState, value.operations); save(value);
      }
      let response;
      try { response = await remote('mutate', { personId: context.personId, baseRevision: value.revision, operation: op }); }
      catch (e) { if (e.code === 'CONFLICT') { await markConflict(e.message); if (!load().conflict) continue; } throw e; }
      const canonical = await download(response.manifest);
      value = load();
      if (!value.operations[0] || value.operations[0].id !== op.id) failure('SYNC_CHANGED', '同步队列已变化，请重试');
      value.operations.shift();
      if (value.operations.length && response.manifest.revision !== response.appliedRevision) {
        value.conflict = { revision: response.manifest.revision, state: canonical, message: '云端在同步期间又有修改，请核对后继续', at: Date.now() };
        save(value); failure('CONFLICT', value.conflict.message);
      }
      value.baseState = canonical; value.revision = response.manifest.revision; value.state = replay(canonical, value.operations); value.lastSyncAt = Date.now(); save(value);
      if (op.method === 'attachAudio' && value.localAudio[op.args[0]]) { try { onAudioSynced(op.args[1], value.localAudio[op.args[0]], context.userId); } catch (ignored) {} }
    }
    const { manifest } = await remote('manifest', { personId: context.personId });
    if (manifest.revision !== load().revision || !vault.read(scope)) {
      const canonical = await download(manifest), value = load();
      if (value.operations.length) { value.conflict = { revision: manifest.revision, state: canonical, message: '下载期间本机产生了新修改，请核对后同步', at: Date.now() }; save(value); failure('CONFLICT', value.conflict.message); }
      value.baseState = canonical; value.state = clone(canonical); value.revision = manifest.revision; value.lastSyncAt = Date.now(); save(value);
    }
    lastCheckedAt = Date.now(); return read();
  }
  function sync() {
    if (deleting) return Promise.reject(Object.assign(new Error('正在删除记录，请稍候'), { code: 'DELETE_PENDING' }));
    if (running) return running;
    running = run().catch(e => { lastError = e.message; throw e; }).finally(() => { running = null; onChange(); }); return running;
  }
  async function commit(method, ...args) {
    await sync();
    const result = invoke(method, args), op = load().operations[0];
    try { await sync(); return result; }
    catch (e) {
      // 服务端明确拒绝确认时撤销本机的乐观确认，候选与来源仍在。
      if (method === 'confirmBatch' && ['NODE_LIMIT', 'STALE_INPUT', 'CONFLICT', 'EMPTY_SELECTION', 'REPLACE_REQUIRED', 'VALIDATION_ERROR'].includes(e.code)) {
        const value = load(); value.operations = value.operations.filter(x => x.id !== op.id); value.state = replay(value.baseState, value.operations); save(value);
      }
      throw e;
    }
  }
  async function deleteRecord(recordId) {
    clearTimeout(timer);
    try { await sync(); } catch (e) { if (e.code !== 'DELETE_PENDING') throw e; }
    deleting = true;
    try {
    const response = await remote('deleteRecord', { personId: context.personId, recordId, baseRevision: load().revision });
    const canonical = await download(response.manifest), value = load();
    value.baseState = canonical; value.state = replay(canonical, value.operations); value.revision = response.manifest.revision;
    value.conflict = null; value.lastSyncAt = Date.now(); save(value); return read();
    } finally { deleting = false; }
  }
  function resolve(choice) {
    const value = load(); if (!value.conflict) return;
    const archive = scope + '_conflict_' + Date.now(); vault.write(archive, value); value.archives.push({ scope: archive, at: Date.now() });
    const remoteState = value.conflict.state, revision = value.conflict.revision;
    const operations = choice === 'local' ? value.operations : [];
    const state = replay(remoteState, operations); // 失败时原文件与冲突保持不变。
    Object.assign(value, { baseState: remoteState, revision, operations, state, conflict: null }); save(value); schedule();
  }
  function status() { const value = load(); return { pending: value.operations.length, syncing: !!running, conflict: !!value.conflict, error: lastError, lastSyncAt: Math.max(lastCheckedAt, value.lastSyncAt || 0), label: value.conflict ? '有同步冲突' : running ? '正在同步' : value.operations.length ? '已保存本机 · 等待同步' : lastError ? '云端暂不可用 · 本机可读' : value.lastSyncAt ? '已同步到云端' : '等待首次同步' }; }
  const engine = { read, sync, commit, deleteRecord, resolve, status, journal: () => clone(load()), context, dispose() { clearTimeout(timer); } };
  METHODS.forEach(method => { engine[method] = (...args) => invoke(method, args); });
  return engine;
}
module.exports = { createSyncEngine };
