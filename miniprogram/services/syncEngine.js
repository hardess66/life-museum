const { removeRecords } = require('./recordDeletion');
const { initial, uid } = require('./repository');
const { METHODS, applyOperation, clone, failure } = require('./operations');
function createSyncEngine({
  context,
  vault,
  remote,
  prepareAudio,
  onAudioSynced = () => {},
  onChange = () => {}
}) {
  const scope = 'person_' + context.userId + '_' + context.personId;
  let deleting = false;
  let running = null,
    timer = null,
    lastError = '',
    lastCheckedAt = 0;
  const empty = () => {
    const state = Object.assign(initial(), { person: clone(context.person) });
    return {
      revision: 0,
      baseState: state,
      state: clone(state),
      operations: [],
      localAudio: {},
      archives: [],
      lastSyncAt: null,
      conflict: null
    };
  };
  const load = () => vault.read(scope) || empty();
  const save = (value) => {
    vault.write(scope, value);
    onChange();
  };
  function replay(base, operations) {
    return operations.reduce((state, op) => applyOperation(state, op).state, clone(base));
  }
  function conflictingDrafts(value, remoteState) {
    const ids = Object.keys(value.drafts || {});
    return ids.filter((id) => {
      const local = value.state.records.find((r) => r.id === id);
      const remote = remoteState.records.find((r) => r.id === id);
      if (!local || !remote) return true;
      if (value.drafts[id].fields)
        return local.title !== remote.title || local.currentText !== remote.currentText;
      return local.guidance && remote.guidance && local.guidance.version !== remote.guidance.version;
    });
  }
  function read() {
    const value = load(),
      state = clone(value.state);
    for (const record of state.records) {
      const draft = (value.drafts || {})[record.id];
      if (!draft) continue;
      if (draft.fields) {
        Object.assign(record, draft.fields);
        record.inputVersion = draft.inputVersion;
      } else if (record.guidance) {
        record.guidance.draft = draft.draft;
        record.guidance.draftSourceRecordIds = draft.draftSourceRecordIds;
        if (draft.opening) record.guidance.draftOpening = draft.opening;
        if (
          record.correction &&
          record.correction.proposal &&
          record.correction.proposal.instruction !== draft.draft
        )
          delete record.correction.proposal;
      }
    }
    return state;
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => sync().catch(() => {}), 2200);
  }
  function invoke(method, args) {
    if (deleting) failure('DELETE_PENDING', '正在删除记录，请稍候');
    const value = load();
    if (method === 'applyTranscript') {
      const record = value.state.records.find((x) => x.id === args[0]);
      if (record && value.localAudio[args[0]] === args[2]) args[2] = record.audioPath;
    }
    const draft = (value.drafts || {})[args[0]];
    if (method === 'saveRevisionProposal' && draft && draft.draft !== args[2])
      failure('STALE_INPUT', '修改要求已变化，请重新生成');
    if (method === 'saveRevisionProposal' && draft) args[4] = draft.draftSourceRecordIds || [];
    if (method === 'applyTranscript' && draft && draft.fields)
      failure('STALE_INPUT', '文字有未提交修改，请先保存后再转写');
    if (method === 'storeBatch' && draft && draft.fields && draft.fields.currentText !== args[2])
      failure('STALE_INPUT', '文字已变化，请重新整理');
    if (method === 'appendGuidedAnswer' && args[3] === undefined && draft)
      args[3] = draft.draftSourceRecordIds;
    const operation = { id: uid('op'), occurredAt: Date.now(), method, args: clone(args) };
    const applied = applyOperation(value.state, operation);
    const record = method === 'saveGuidedDraft' && applied.result;
    if (record) {
      value.drafts = value.drafts || {};
      value.drafts[record.id] = {
        draft: record.guidance.draft,
        draftSourceRecordIds: record.guidance.draftSourceRecordIds,
        opening: args[3] || null
      };
      save(value);
      return record;
    }
    if (method === 'saveRecord' && !args[2]) {
      value.drafts = value.drafts || {};
      value.drafts[args[0]] = {
        fields: { title: applied.result.title, currentText: applied.result.currentText },
        inputVersion: applied.result.inputVersion
      };
      save(value);
      return applied.result;
    }
    if (['saveRecord', 'appendGuidedAnswer', 'saveRevisionProposal'].includes(method) && value.drafts)
      delete value.drafts[args[0]];
    value.state = applied.state;
    value.operations.push(operation);
    if (method === 'attachAudio' && !String(args[1]).startsWith('cloud://'))
      value.localAudio[args[0]] = args[1];
    save(value);
    schedule();
    return applied.result;
  }
  function purgeLocal(ids) {
    if (!ids || !ids.length) return;
    const removed = new Set(ids),
      paths = new Set(),
      files = new Set(),
      visited = new Set(),
      updates = [];
    function scrub(target) {
      if (visited.has(target)) return;
      visited.add(target);
      const value = vault.read(target);
      if (!value) return;
      const related = new Set(ids);
      for (const id of ids) if (value.drafts) delete value.drafts[id];
      for (const state of [value.state, value.baseState, value.conflict && value.conflict.state].filter(
        Boolean
      )) {
        state.batches.filter((b) => removed.has(b.recordId)).forEach((b) => related.add(b.id));
        state.events.filter((e) => removed.has(e.recordId)).forEach((e) => related.add(e.id));
        for (const r of state.records)
          if (removed.has(r.id) && r.audioPath)
            (String(r.audioPath).startsWith('cloud://') ? files : paths).add(r.audioPath);
        removeRecords(state, ids);
      }
      value.operations = (value.operations || []).filter(
        (op) =>
          ![...related].some((id) => JSON.stringify(op.args).includes(id) || id === 'record_' + op.id + '_1')
      );
      for (const id of ids) {
        if (value.localAudio && value.localAudio[id]) {
          paths.add(value.localAudio[id]);
          delete value.localAudio[id];
        }
      }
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
      const ids = manifest.chunks.slice(i, i + 8),
        result = await remote('chunks', { personId: context.personId, ids });
      for (const key of ids) {
        const part = result.chunks.find((x) => x.id === key);
        if (!part) failure('INVALID_RESPONSE', '云端材料不完整，本机资料仍保留');
        text += part.text;
      }
    }
    return JSON.parse(text);
  }
  async function markConflict(message) {
    const { manifest } = await remote('manifest', { personId: context.personId }),
      state = await download(manifest);
    const value = load();
    if (!value.operations.length) {
      Object.assign(value, {
        revision: manifest.revision,
        state,
        baseState: clone(state),
        conflict: null,
        lastSyncAt: Date.now()
      });
    } else value.conflict = { revision: manifest.revision, state, message, at: Date.now() };
    save(value);
  }
  async function run() {
    clearTimeout(timer);
    lastError = '';
    onChange();
    if (load().conflict) failure('CONFLICT', '本机和云端都有修改，请先在同步页面处理冲突');
    while (load().operations.length) {
      let value = load(),
        op = value.operations[0];
      if (op.method === 'attachAudio' && !String(op.args[1]).startsWith('cloud://')) {
        const asset = await prepareAudio(context, op, value.localAudio[op.args[0]] || op.args[1]);
        value = load();
        op = Object.assign({}, op, { args: [op.args[0], asset.fileID, op.args[2], asset.id] });
        value.operations[0] = op;
        value.operations = value.operations.map((pending) =>
          pending.method === 'applyTranscript' &&
          pending.args[0] === op.args[0] &&
          pending.args[2] === value.localAudio[op.args[0]]
            ? { ...pending, args: [pending.args[0], pending.args[1], asset.fileID, pending.args[3]] }
            : pending
        );
        value.state = replay(value.baseState, value.operations);
        save(value);
      }
      let response;
      try {
        response = await remote('mutate', {
          personId: context.personId,
          baseRevision: value.revision,
          operation: op
        });
      } catch (e) {
        if (e.code === 'CONFLICT') {
          await markConflict(e.message);
          if (!load().conflict) continue;
        }
        throw e;
      }
      const sameRevision =
        response.manifest.revision === response.appliedRevision &&
        response.appliedRevision === value.revision + 1;
      const canonical =
        sameRevision && response.replayVersion === 1 && op.occurredAt
          ? applyOperation(value.baseState, op).state
          : await download(response.manifest);
      value = load();
      value.operations.shift();
      if (value.operations.length && response.manifest.revision !== response.appliedRevision) {
        value.conflict = {
          revision: response.manifest.revision,
          state: canonical,
          message: '云端在同步期间又有修改，请核对后继续',
          at: Date.now()
        };
        save(value);
        failure('CONFLICT', value.conflict.message);
      }
      value.baseState = canonical;
      value.revision = response.manifest.revision;
      value.state = replay(canonical, value.operations);
      value.lastSyncAt = Date.now();
      save(value);
      if (op.method === 'attachAudio' && value.localAudio[op.args[0]]) {
        onAudioSynced(op.args[1], value.localAudio[op.args[0]], context.userId);
      }
    }
    const { manifest } = await remote('manifest', { personId: context.personId });
    if (manifest.revision !== load().revision || !vault.read(scope)) {
      const canonical = await download(manifest),
        value = load();
      const draftIds = conflictingDrafts(value, canonical);
      if (value.operations.length || draftIds.length) {
        value.conflict = {
          revision: manifest.revision,
          state: canonical,
          draftIds,
          message: '本机和云端都有修改，请核对后同步',
          at: Date.now()
        };
        save(value);
        failure('CONFLICT', value.conflict.message);
      }
      value.baseState = canonical;
      value.state = clone(canonical);
      value.revision = manifest.revision;
      value.lastSyncAt = Date.now();
      save(value);
    }
    lastCheckedAt = Date.now();
    return read();
  }
  function sync() {
    if (deleting)
      return Promise.reject(Object.assign(new Error('正在删除记录，请稍候'), { code: 'DELETE_PENDING' }));
    if (running) return running;
    running = run()
      .catch((e) => {
        lastError = e.message;
        throw e;
      })
      .finally(() => {
        running = null;
        onChange();
      });
    return running;
  }
  async function commit(method, ...args) {
    await sync();
    const result = invoke(method, args),
      op = load().operations[0];
    try {
      await sync();
      return result;
    } catch (e) {
      // 服务端明确拒绝确认时撤销本机的乐观确认，候选与来源仍在。
      if (
        ['confirmBatch', 'applyRevision'].includes(method) &&
        [
          'NODE_LIMIT',
          'STALE_INPUT',
          'CONFLICT',
          'EMPTY_SELECTION',
          'REPLACE_REQUIRED',
          'VALIDATION_ERROR',
          'NOT_FOUND',
          'ALREADY_CONFIRMED',
          'FORBIDDEN'
        ].includes(e.code)
      ) {
        const value = load();
        value.operations = value.operations.filter((x) => x.id !== op.id);
        value.state = replay(value.baseState, value.operations);
        save(value);
      }
      throw e;
    }
  }
  async function deleteRecord(recordId) {
    if (deleting) failure('DELETE_PENDING', '正在删除记录，请稍候');
    clearTimeout(timer);
    deleting = true;
    try {
      if (running) {
        try {
          await running;
        } catch (e) {
          if (e.code !== 'DELETE_PENDING') throw e;
        }
      }
      const pending = load(),
        related = new Set([recordId]);
      pending.state.records
        .filter((r) => r.guidanceParent && r.guidanceParent.recordId === recordId)
        .forEach((r) => related.add(r.id));
      pending.state.batches.filter((b) => related.has(b.recordId)).forEach((b) => related.add(b.id));
      pending.state.events.filter((e) => related.has(e.recordId)).forEach((e) => related.add(e.id));
      const disposable = [
        'saveRecord',
        'saveGuidedDraft',
        'setGuidedSmart',
        'appendGuidedAnswer',
        'appendGuidedQuestion',
        'attachAudio',
        'applyTranscript',
        'storeBatch',
        'saveCandidates'
      ];
      const skipSync =
        !pending.conflict &&
        pending.baseState.records.some((r) => r.id === recordId) &&
        pending.operations.every((op) => disposable.includes(op.method) && related.has(op.args[0]));
      if (!skipSync) {
        try {
          await run();
        } catch (e) {
          if (e.code !== 'DELETE_PENDING') throw e;
        }
      }
      let response;
      try {
        response = await remote('deleteRecord', {
          personId: context.personId,
          recordId,
          baseRevision: load().revision
        });
      } catch (e) {
        if (e.code !== 'CONFLICT') throw e;
        await run();
        response = await remote('deleteRecord', {
          personId: context.personId,
          recordId,
          baseRevision: load().revision
        });
      }
      const canonical = await download(response.manifest),
        value = load();
      value.baseState = canonical;
      value.state = replay(canonical, value.operations);
      value.revision = response.manifest.revision;
      value.conflict = null;
      value.lastSyncAt = Date.now();
      save(value);
      return read();
    } finally {
      deleting = false;
    }
  }
  function resolve(choice) {
    const value = load();
    if (!value.conflict) return;
    const archive = scope + '_conflict_' + Date.now();
    vault.write(archive, value);
    value.archives.push({ scope: archive, at: Date.now() });
    const remoteState = value.conflict.state,
      revision = value.conflict.revision;
    const operations = choice === 'local' ? value.operations : [];
    if (choice !== 'local') for (const id of conflictingDrafts(value, remoteState)) delete value.drafts[id];
    const state = replay(remoteState, operations); // 失败时原文件与冲突保持不变。
    Object.assign(value, { baseState: remoteState, revision, operations, state, conflict: null });
    save(value);
    schedule();
  }
  function status() {
    const value = load();
    return {
      pending: value.operations.length,
      syncing: !!running,
      conflict: !!value.conflict,
      error: lastError,
      lastSyncAt: Math.max(lastCheckedAt, value.lastSyncAt || 0),
      label: value.conflict
        ? '有同步冲突'
        : running
          ? '正在同步'
          : value.operations.length
            ? '已保存本机 · 等待同步'
            : lastError
              ? '云端暂不可用 · 本机可读'
              : value.lastSyncAt
                ? '已同步到云端'
                : '等待首次同步'
    };
  }
  const engine = {
    read,
    sync,
    commit,
    deleteRecord,
    resolve,
    status,
    journal: () => clone(load()),
    context,
    dispose() {
      clearTimeout(timer);
    }
  };
  METHODS.forEach((method) => {
    engine[method] = (...args) => invoke(method, args);
  });
  return engine;
}
module.exports = { createSyncEngine };
