const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { validateSnapshot } = require('./snapshot');
const { applyOperation, clone, failure } = require('./shared/services/operations');
const { removeRecords } = require('./shared/services/recordDeletion');
const { initial } = require('./shared/services/repository');
const { GuideInput, validateGuideReply } = require('./ai/guide');
const hash = text => crypto.createHash('sha256').update(text).digest('hex');
const id = (prefix, value) => prefix + '_' + hash(value).slice(0, 40);
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(value);
const CHUNK_BYTES = 40 * 1024;
function pack(state) {
  const text = JSON.stringify(state), bytes = Buffer.byteLength(text);
  if (bytes > 8 * 1024 * 1024) failure('PERSON_SIZE_LIMIT', '这位成员的历史材料较多，请先导出整理，未提交内容仍保留');
  const chunks = []; let current = '', size = 0;
  for (const char of text) { const n = Buffer.byteLength(char); if (size + n > CHUNK_BYTES) { chunks.push(current); current = ''; size = 0; } current += char; size += n; }
  if (current) chunks.push(current);
  return chunks.map(text => ({ id: hash(text), text }));
}
function createService(store, media, ai) {
  const authId = context => { if (!context || !context.OPENID || !context.APPID) failure('LOGIN_REQUIRED', '请先通过微信登录'); return id('user', context.APPID + ':' + context.OPENID); };
  async function access(userId, personId, deleting = false) {
    if (!validId(personId)) failure('VALIDATION_ERROR', '人物标识不正确');
    const head = await store.get('people', personId);
    if (!head) failure('NOT_FOUND', '人物不存在');
    const member = await store.get('memberships', id('membership', head.familyId + ':' + userId));
    if (!member) failure('FORBIDDEN', '你没有访问这个家族的权限');
    if (head.purgeRecord && !deleting) failure('DELETE_PENDING', '正在同步删除记录，请稍后重试');
    return { head, member };
  }
  async function stateFor(head) {
    if (!head.chunks.length) return Object.assign(initial(), { person: clone(head.person) });
    const chunks = await Promise.all(head.chunks.map(chunkId => store.get('chunks', chunkId)));
    if (chunks.some(x => !x)) failure('CLOUD_DATA_ERROR', '云端材料缺失，请联系管理员恢复备份');
    return JSON.parse(chunks.map(x => x.text).join(''));
  }
  async function writeChunks(personId, state, purging = false) {
    const chunks = pack(state), now = Date.now();
    // 人物命名空间防止通过相同内容的 hash 跨人物读到资料。
    for (const chunk of chunks) { chunk.id = personId + '_' + chunk.id; await store.transaction(async tx => {
      const current = await tx.get('people', personId);
      if (current && current.purgeRecord && !purging) failure('DELETE_PENDING', '记录正在删除，请稍后重试');
      if (current && (current.deletedRecords || []).some(key => state.records.some(r => r.id === key))) failure('RECORD_DELETED', '记录已删除，不能重新提交');
      await tx.set('chunks', chunk.id, { personId, text: chunk.text, touchedAt: now });
    }); }
    return chunks.map(x => x.id);
  }
  const manifest = head => ({ personId: head.id, familyId: head.familyId, revision: head.revision, deletedRecords: head.deletedRecords || [], chunks: head.chunks, person: head.person, nodeCount: head.nodeCount, updatedAt: head.updatedAt });
  async function catalog(userId) {
    const user = await store.get('users', userId), families = [];
    if (!user) failure('LOGIN_REQUIRED', '请先登录');
    for (const familyId of user.familyIds || []) {
      const member = await store.get('memberships', id('membership', familyId + ':' + userId));
      if (!member) continue;
      const family = await store.get('families', familyId); if (!family) continue;
      const people = [];
      for (const personId of family.personIds) { const head = await store.get('people', personId); if (head) people.push({ id: head.id, name: head.person.name, birthYear: head.person.birthYear, person: head.person, nodeCount: head.nodeCount, revision: head.revision }); }
      families.push({ id: family.id, name: family.name, role: member.role, people, relations: family.relations || [] });
    }
    return { user: { id: userId, openid: user.openid, nickname: user.nickname || '', registeredAt: user.registeredAt || null }, families };
  }
  async function login(userId, context) {
    await store.transaction(async tx => {
      const existing = await tx.get('users', userId);
      // 身份只取自微信云调用上下文，旧账号沿用原 ID 和家族关联。
      await tx.set('users', userId, {
        ...(existing || { id: userId, familyIds: [], createdAt: Date.now() }),
        appid: context.APPID, openid: context.OPENID, lastLoginAt: Date.now()
      });
    });
    return catalog(userId);
  }
  async function createFamily(userId, data) {
    const name = String(data.name || '').trim();
    if (!name || name.length > 40 || !validId(data.requestId)) failure('VALIDATION_ERROR', '家族名称请填写 1–40 字');
    const familyId = id('family', userId + ':' + data.requestId);
    await store.transaction(async tx => {
      const user = await tx.get('users', userId); if (!user) failure('LOGIN_REQUIRED', '请重新登录');
      if (await tx.get('families', familyId)) return;
      if (user.familyIds.length >= 100) failure('FAMILY_LIMIT', '已达到当前账号的家族容量，请联系管理员');
      await tx.set('families', familyId, { id: familyId, name, personIds: [], createdAt: Date.now() });
      await tx.set('memberships', id('membership', familyId + ':' + userId), { familyId, userId, role: 'owner' });
      user.familyIds.push(familyId); await tx.set('users', userId, user);
    });
    return { familyId, ...(await catalog(userId)) };
  }
  async function completeOnboarding(userId, data) {
    const nickname = String(data.nickname || '').trim(), name = String(data.familyName || '').trim();
    if (!nickname || nickname.length > 32) failure('VALIDATION_ERROR', '请填写 1–32 字的账号昵称');
    if (!name || name.length > 40) failure('VALIDATION_ERROR', '请填写 1–40 字的家族名称');
    const familyId = id('family', userId + ':onboarding'), personId = id('person', userId + ':onboarding');
    const person = applyOperation(initial(), { id: 'first_profile', method: 'savePerson', args: [{ name: data.personName, birthYear: data.birthYear || '', bio: '' }] }).state.person;
    person.id = personId;
    await store.transaction(async tx => {
      const user = await tx.get('users', userId);
      if (!user) failure('LOGIN_REQUIRED', '请先通过微信登录');
      // 同一微信账号首次建档有固定标识：响应丢失、重复点击、两设备并发均不重复创建。
      if (user.onboarding) return;
      if ((user.familyIds || []).length) failure('VALIDATION_ERROR', '你已有家族档案，请刷新后选择家人');
      const now = Date.now();
      await tx.set('families', familyId, { id: familyId, name, personIds: [personId], createdAt: now });
      await tx.set('memberships', id('membership', familyId + ':' + userId), { familyId, userId, role: 'owner' });
      await tx.set('people', personId, { id: personId, familyId, person, revision: 0, chunks: [], nodeCount: 0, updatedAt: now });
      await tx.set('users', userId, { ...user, nickname, registeredAt: now, familyIds: [familyId], onboarding: { familyId, personId } });
    });
    const user = await store.get('users', userId);
    return { ...user.onboarding, ...(await catalog(userId)) };
  }
  async function createPerson(userId, data) {
    if (!validId(data.familyId) || !validId(data.requestId)) failure('VALIDATION_ERROR', '家族标识不正确');
    const personId = id('person', userId + ':' + data.requestId), personState = initial();
    const operation = { id: data.requestId, method: 'savePerson', args: [data.person] };
    const checked = applyOperation(personState, operation).state.person; checked.id = personId;
    await store.transaction(async tx => {
      const member = await tx.get('memberships', id('membership', data.familyId + ':' + userId));
      if (!member || member.role === 'viewer') failure('FORBIDDEN', '没有管理这个家族的权限');
      const family = await tx.get('families', data.familyId);
      if (!family) failure('NOT_FOUND', '家族不存在');
      if (await tx.get('people', personId)) return;
      if (family.personIds.length >= 1000) failure('PERSON_LIMIT', '家族人物较多，请联系管理员扩容');
      await tx.set('people', personId, { id: personId, familyId: family.id, person: checked, revision: 0, chunks: [], nodeCount: 0, updatedAt: Date.now() });
      family.personIds.push(personId); await tx.set('families', family.id, family);
    });
    return { personId, ...(await catalog(userId)) };
  }
  async function setRelation(userId, data) {
    const { familyId, source, target } = data;
    const label = String(data.label || '').trim();
    if (!validId(familyId) || !validId(source) || !validId(target) || source === target || (!data.remove && (!label || label.length > 20))) failure('VALIDATION_ERROR', '请选择两个不同人物，并填写 1–20 字的关系');
    await store.transaction(async tx => {
      const member = await tx.get('memberships', id('membership', familyId + ':' + userId));
      if (!member || member.role === 'viewer') failure('FORBIDDEN', '没有管理这个家族的权限');
      const family = await tx.get('families', familyId);
      if (!family || !family.personIds.includes(source) || !family.personIds.includes(target)) failure('VALIDATION_ERROR', '关系双方必须属于当前家族');
      const key = id('relation', [source, target].sort().join(':'));
      const relations = (family.relations || []).filter(r => r.id !== key);
      if (!data.remove) relations.push({ id: key, source, target, label });
      await tx.set('families', familyId, { ...family, relations });
    });
    return catalog(userId);
  }
  async function mutate(userId, data) {
    const { head, member } = await access(userId, data.personId);
    if (member.role === 'viewer') failure('FORBIDDEN', '此账号只有查看权限');
    const op = data.operation;
    if (!op || !validId(op.id) || !Array.isArray(op.args) || Buffer.byteLength(JSON.stringify(op)) > 300 * 1024) failure('INVALID_OPERATION', '同步操作过大或格式不正确');
    const receiptId = id('receipt', head.id + ':' + op.id), digest = hash(JSON.stringify(op));
    const oldReceipt = await store.get('receipts', receiptId);
    if (oldReceipt) { if (oldReceipt.digest !== digest || oldReceipt.userId !== userId) failure('OPERATION_REUSED', '同步标识已被其他内容使用'); return { manifest: manifest(head), appliedRevision: oldReceipt.revision }; }
    if (head.revision !== data.baseRevision) failure('CONFLICT', '云端资料已在其他设备更新，请查看同步冲突');
    const before = await stateFor(head);
    if (op.method === 'attachAudio') {
      const asset = await store.get('assets', op.args[3]);
      if (!asset || asset.personId !== head.id || asset.userId !== userId || asset.status !== 'ready' || asset.fileID !== op.args[1]) failure('INVALID_ASSET', '原声尚未完成云端校验，请重新同步');
    }
    const after = applyOperation(before, op).state;
    if (!after.person || after.person.id !== head.id) failure('INVALID_OPERATION', '操作不能改变人物归属');
    const count = after.events.filter(e => e.status === 'confirmed').length;
    if (count > 100) failure('NODE_LIMIT', '每位成员最多 100 个有效节点');
    const chunks = await writeChunks(head.id, after), next = Object.assign({}, head, { chunks, person: after.person, nodeCount: count, revision: head.revision + 1, updatedAt: Date.now() });
    await store.transaction(async tx => {
      const current = await tx.get('people', head.id), receipt = await tx.get('receipts', receiptId);
      const permission = await tx.get('memberships', id('membership', head.familyId + ':' + userId));
      if (!permission || permission.role === 'viewer') failure('FORBIDDEN', '家族编辑权限已变更');
      if (receipt) { if (receipt.digest !== digest || receipt.userId !== userId) failure('OPERATION_REUSED', '同步标识重复'); return; }
      if (current.purgeRecord) failure('DELETE_PENDING', '记录正在删除，请稍后重试');
      if (current.revision !== head.revision) failure('CONFLICT', '云端资料已更新，本机修改仍保留');
      await tx.set('history', head.id + '_r' + head.revision, { ...head, preservedAt: Date.now() });
      await tx.set('people', head.id, next);
      await tx.set('receipts', receiptId, { userId, personId: head.id, digest, revision: next.revision, createdAt: Date.now() });
    });
    return { manifest: manifest(await store.get('people', head.id)), appliedRevision: next.revision };
  }
  async function reserveAsset(userId, data) {
    const { head, member } = await access(userId, data.personId);
    if (member.role === 'viewer' || !validId(data.uploadId)) failure('FORBIDDEN', '无法上传这份素材');
    const assetId = id('asset', head.id + ':' + userId + ':' + data.uploadId), old = await store.get('assets', assetId);
    if (old) return old;
    const asset = { id: assetId, personId: head.id, familyId: head.familyId, userId, cloudPath: 'life/' + userId + '/' + head.id + '/' + assetId + '.mp3', status: 'pending', createdAt: Date.now() };
    await store.set('assets', assetId, asset); return asset;
  }
  async function finalizeAsset(userId, data) {
    const asset = await store.get('assets', data.assetId);
    if (!asset || asset.userId !== userId) failure('FORBIDDEN', '素材不属于当前账号');
    const { member } = await access(userId, asset.personId);
    if (member.role === 'viewer') failure('FORBIDDEN', '没有归档素材的权限');
    if (asset.status === 'ready') { if (asset.fileID !== data.fileID && asset.sourceFileID !== data.fileID) failure('INVALID_ASSET', '已完成的素材不能替换'); return asset; }
    if (typeof data.fileID !== 'string' || !media.matches(data.fileID, asset.cloudPath)) failure('INVALID_ASSET', '素材路径或云环境不正确');
    const buffer = await media.download(data.fileID);
    if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > 7 * 1024 * 1024 || !(buffer.subarray(0, 3).toString() === 'ID3' || (buffer[0] === 255 && (buffer[1] & 224) === 224))) failure('INVALID_AUDIO', '原声格式或大小不正确');
    const sha256 = hash(buffer);
    // 校验后的原声复制到客户端不可写的区域，防止上传者后续替换来源。
    const fileID = await media.upload('life-private/' + asset.familyId + '/' + asset.personId + '/' + asset.id + '.mp3', buffer);
    Object.assign(asset, { status: 'ready', fileID, sourceFileID: data.fileID, size: buffer.length, sha256, verifiedAt: Date.now() });
    await store.set('assets', asset.id, asset);
    if (media.remove) { try { await media.remove(data.fileID); } catch (ignored) {} }
    return asset;
  }
  async function uploadTicket(userId, data, importing) {
    if (importing) {
      const { head, member } = await access(userId, data.personId);
      if (member.role === 'viewer' || !validId(data.requestId)) failure('FORBIDDEN', '无法上传迁移资料');
      if (head.revision !== 0) failure('IMPORT_TARGET_USED', '迁移目标已存在资料，请使用一个新人物');
      return media.ticket('life-imports/' + userId + '/' + head.id + '/' + data.requestId + '.json');
    }
    const asset = await store.get('assets', data.assetId);
    if (!asset || asset.userId !== userId) failure('FORBIDDEN', '素材不属于当前账号');
    const { member } = await access(userId, asset.personId);
    if (member.role === 'viewer' || asset.status !== 'pending') failure('FORBIDDEN', '已归档原声不能重新上传');
    // 凭证仅授权这一个暂存对象；绝不签发归档区或备份区的写权限。
    return media.ticket(asset.cloudPath);
  }
  async function authorizedAsset(userId, assetId) {
    const asset = await store.get('assets', assetId);
    if (!asset || asset.status !== 'ready') failure('NOT_FOUND', '云端素材尚不可用');
    await access(userId, asset.personId); return asset;
  }
  async function extract(userId, data) {
    const { head } = await access(userId, data.personId), state = await stateFor(head);
    const record = state.records.find(x => x.id === data.recordId);
    if (!record || record.inputVersion !== data.inputVersion || record.currentText !== data.text) failure('STALE_INPUT', '正文已变化，请重新同步后提取');
    const input = { text: record.currentText, inputVersion: record.inputVersion, person: { name: state.person.name, birthYear: state.person.birthYear, bio: state.person.bio } };
    const cacheId = id('ai', head.id + ':' + record.id + ':' + hash(JSON.stringify(input)) + ':' + (ai.extractVersion || ai.version));
    return cachedAI(userId, head.id, cacheId, async () => ({ events: await ai.extract(input), inputVersion: input.inputVersion }));
  }
  async function guide(userId, data) {
    const { head, member } = await access(userId, data.personId);
    if (member.role === 'viewer') failure('FORBIDDEN', '此账号只有查看权限');
    const state = await stateFor(head), record = state.records.find(r => r.id === data.recordId);
    if (!record || !record.guidance || record.guidance.version !== data.guidanceVersion) failure('STALE_INPUT', '对话已变化，请同步后继续');
    if (!record.guidance.smart) failure('VALIDATION_ERROR', '请先开启这段讲述的智能追问');
    if (!ai.guide) failure('NOT_FOUND', '智能追问尚未部署，可以继续使用基础引导');
    const input = GuideInput.parse({ person: { name: state.person.name, birthYear: state.person.birthYear, bio: state.person.bio }, topic: record.guidance.topic, guidanceVersion: record.guidance.version, messages: record.guidance.messages.map(m => ({ role: m.role, content: m.content })) });
    const cacheId = id('guide', head.id + ':' + record.id + ':' + hash(JSON.stringify(input)) + ':' + (ai.guideVersion || ai.version));
    return cachedAI(userId, head.id, cacheId, async () => ({ ...validateGuideReply(await ai.guide(input)), guidanceVersion: input.guidanceVersion }));
  }
  async function cachedAI(userId, personId, cacheId, work) {
    const token = crypto.randomBytes(16).toString('hex');
    const cached = await store.transaction(async tx => {
      const old = await tx.get('aiResults', cacheId);
      if (old && old.result) return old.result;
      if (old && old.leaseUntil > Date.now()) failure('AI_PROCESSING', '云端仍在处理这份材料，请稍后重试，避免重复计费');
      await tx.set('aiResults', cacheId, { personId, token, leaseUntil: Date.now() + 120000, createdAt: Date.now() }); return null;
    });
    if (cached) return cached;
    try {
      await rateLimit(userId); const result = await work();
      await store.transaction(async tx => { const lease = await tx.get('aiResults', cacheId); const current = await tx.get('people', personId); if (current && current.purgeRecord) failure('DELETE_PENDING', '记录正在删除'); if (lease && lease.token === token) await tx.set('aiResults', cacheId, { personId, result, createdAt: Date.now() }); });
      return result;
    } catch (e) {
      await store.transaction(async tx => { const lease = await tx.get('aiResults', cacheId); if (lease && lease.token === token) await tx.remove('aiResults', cacheId); }); throw e;
    }
  }
  async function rateLimit(userId) {
    const today = new Date().toISOString().slice(0, 10), key = userId + '_' + today;
    await store.transaction(async tx => { const meter = await tx.get('usage', key) || { calls: 0, userId, day: today }; if (meter.calls >= 100) failure('AI_DAILY_LIMIT', '今日 AI 调用较多，请明天再试；阅读、记录与同步仍可使用'); meter.calls++; await tx.set('usage', key, meter); });
  }
  async function backup(head) {
    if (head.purgeRecord) return finishDeletion(head.id);
    const key = head.id + '_r' + head.revision, existing = await store.get('backups', key);
    if (existing) return existing;
    const state = await stateFor(head), json = JSON.stringify(state), digest = hash(json);
    const fileID = await media.upload('life-backups/' + head.familyId + '/' + head.id + '/r' + head.revision + '-' + digest + '.json.gz', zlib.gzipSync(Buffer.from(json)));
    const item = { id: key, personId: head.id, revision: head.revision, nodeCount: head.nodeCount, sha256: digest, fileID, preservedAt: Date.now() };
    try {
      await store.transaction(async tx => {
        const current = await tx.get('people', head.id);
        if (!current || current.purgeRecord || current.revision !== head.revision) failure('CONFLICT', '资料已变化，请稍后备份');
        await tx.set('backups', key, item);
      });
    } catch (e) { await media.remove(fileID); throw e; }
    return item;
  }
  async function replaceState(userId, head, state, token, extra = {}) {
    state = removeRecords(state, head.deletedRecords || []);
    const chunks = await writeChunks(head.id, state), count = state.events.filter(e => e.status === 'confirmed').length;
    const next = { ...head, ...extra, person: state.person, chunks, nodeCount: count, revision: head.revision + 1, updatedAt: Date.now() };
    await store.transaction(async tx => {
      const current = await tx.get('people', head.id), member = await tx.get('memberships', id('membership', head.familyId + ':' + userId));
      if (!member || member.role === 'viewer') failure('FORBIDDEN', '没有编辑权限');
      if (current.purgeRecord) failure('DELETE_PENDING', '记录正在删除，请稍后重试');
      if (current.revision !== head.revision) failure('CONFLICT', '云端资料已变化，请重新同步后操作');
      await tx.set('history', head.id + '_r' + head.revision, { ...head, preservedAt: Date.now() });
      await tx.set('people', head.id, next);
      await tx.set('receipts', id('receipt', head.id + ':' + token), { userId, personId: head.id, digest: token, revision: next.revision, createdAt: Date.now() });
    });
    return { manifest: manifest(next) };
  }
  async function restore(userId, data) {
    const { head, member } = await access(userId, data.personId);
    if (member.role === 'viewer' || !validId(data.requestId)) failure('FORBIDDEN', '没有恢复权限');
    const token = 'restore_' + data.requestId;
    if (await store.get('receipts', id('receipt', head.id + ':' + token))) return { manifest: manifest(head) };
    if (data.baseRevision !== head.revision) failure('CONFLICT', '云端资料已更新，请同步后重新选择版本');
    let state;
    if (data.backupId) {
      const item = await store.get('backups', data.backupId);
      if (!item || item.personId !== head.id) failure('FORBIDDEN', '备份不属于这个人物');
      const json = zlib.gunzipSync(await media.download(item.fileID), { maxOutputLength: 8 * 1024 * 1024 }).toString();
      if (hash(json) !== item.sha256) failure('CLOUD_DATA_ERROR', '备份校验失败');
      state = validateSnapshot(JSON.parse(json), head.id);
    } else {
      if (!Number.isSafeInteger(data.revision) || data.revision < 0) failure('VALIDATION_ERROR', '版本不正确');
      const previous = await store.get('history', head.id + '_r' + data.revision);
      if (!previous) failure('NOT_FOUND', '历史版本不存在');
      state = await stateFor(previous);
    }
    return replaceState(userId, head, state, token);
  }
  async function importLegacy(userId, data) {
    const { head, member } = await access(userId, data.personId);
    if (member.role === 'viewer' || !validId(data.requestId)) failure('FORBIDDEN', '没有迁移权限');
    if (head.importId === data.requestId) return { manifest: manifest(head) };
    if (head.revision !== 0) failure('IMPORT_TARGET_USED', '迁移目标已存在资料，请使用一个新人物，原数据不会覆盖');
    const path = 'life-imports/' + userId + '/' + head.id + '/' + data.requestId + '.json';
    if (!media.matches(data.fileID, path)) failure('INVALID_SNAPSHOT', '迁移文件路径不正确');
    const buffer = await media.download(data.fileID);
    if (!Buffer.isBuffer(buffer) || buffer.length > 8 * 1024 * 1024) failure('INVALID_SNAPSHOT', '迁移资料超过 8MB');
    const input = JSON.parse(buffer.toString()), state = validateSnapshot(input.state, head.id);
    for (const r of state.records) {
      if (!r.audioPath) { delete r.audioAssetId; continue; }
      const mapping = input.audio && input.audio[r.id], asset = mapping && await authorizedAsset(userId, mapping.assetId);
      if (!asset || asset.personId !== head.id || asset.userId !== userId || asset.fileID !== mapping.fileID) failure('INVALID_ASSET', '旧录音尚未完整上传，原文件仍保留');
      r.audioPath = asset.fileID; r.audioAssetId = asset.id;
    }
    return replaceState(userId, head, state, 'import_' + data.requestId, { importId: data.requestId });
  }

  async function finishDeletion(personId) {
    const head = await store.get('people', personId);
    if (!head || !head.purgeRecord) return;
    const worker = crypto.randomUUID();
    const claimed = await store.transaction(async tx => {
      const current = await tx.get('people', personId);
      if (!current || !current.purgeRecord) return false;
      if (current.purgeRecord.worker && current.purgeRecord.until > Date.now()) failure('DELETE_PENDING', '正在清理云端记录，请稍后重试');
      current.purgeRecord.worker = worker; current.purgeRecord.until = Date.now() + 150000;
      await tx.set('people', personId, current); return true;
    });
    if (!claimed) return;
    try {
    const ids = head.deletedRecords || [], job = head.purgeRecord;
    const retainedAssets = new Set((await stateFor(head)).records.map(r => r.audioAssetId).filter(Boolean));
    // Rewrite each historical snapshot, retaining every other record.
    for (const old of await store.all('history', { id: personId })) {
      const state = removeRecords(await stateFor(old), ids), chunks = await writeChunks(personId, state, true);
      state.records.forEach(r => { if (r.audioAssetId) retainedAssets.add(r.audioAssetId); });
      const { _key, ...value } = old;
      await store.set('history', _key, { ...value, chunks, deletedRecords: ids, nodeCount: state.events.filter(e => e.status === 'confirmed').length });
    }
    for (const old of await store.all('backups', { personId })) {
      const state = removeRecords(JSON.parse(zlib.gunzipSync(await media.download(old.fileID)).toString()), ids);
      const json = JSON.stringify(state), digest = hash(json);
      // Overwrite the same private backup path, so retries cannot orphan an old copy.
      const path = old.fileID.replace(/^cloud:\/\/[^/]+\//, '');
      await media.upload(path, zlib.gzipSync(Buffer.from(json)));
      const { _key, ...value } = old;
      await store.set('backups', _key, { ...value, sha256: digest, nodeCount: state.events.filter(e => e.status === 'confirmed').length });
    }
    for (const assetId of job.assets) {
      if (retainedAssets.has(assetId)) continue;
      const asset = await store.get('assets', assetId);
      if (!asset) continue;
      for (const fileID of new Set([asset.fileID, asset.sourceFileID].filter(Boolean))) await media.remove(fileID);
      await store.remove('assets', assetId);
    }
    for (const row of await store.all('aiResults', { personId })) await store.remove('aiResults', row._key);
    const keep = new Set(head.chunks);
    for (const old of await store.all('history', { id: personId })) old.chunks.forEach(key => keep.add(key));
    for (const row of await store.all('chunks', { personId })) if (!keep.has(row._key)) await store.remove('chunks', row._key);
    await store.transaction(async tx => {
      const current = await tx.get('people', personId);
      if (current.purgeRecord && current.purgeRecord.worker === worker) {
        delete current.purgeRecord; await tx.set('people', personId, current);
      }
    });
    } finally {
      await store.transaction(async tx => {
        const current = await tx.get('people', personId);
        if (current && current.purgeRecord && current.purgeRecord.worker === worker) {
          delete current.purgeRecord.worker; delete current.purgeRecord.until;
          await tx.set('people', personId, current);
        }
      });
    }
  }
  async function deleteRecord(userId, data) {
    const { head, member } = await access(userId, data.personId, true);
    if (member.role === 'viewer') failure('FORBIDDEN', '没有删除权限');
    if (!validId(data.recordId)) failure('VALIDATION_ERROR', '记录标识不正确');
    if (head.purgeRecord) {
      await finishDeletion(head.id);
      return deleteRecord(userId, data);
    }
    if ((head.deletedRecords || []).includes(data.recordId)) return { manifest: manifest(head) };
    if (head.revision !== data.baseRevision) failure('CONFLICT', '资料已更新，请同步后重新删除');
    const before = await stateFor(head);
    if (!before.records.some(r => r.id === data.recordId)) failure('NOT_FOUND', '记录不存在');
    const after = removeRecords(clone(before), [data.recordId]);
    const removed = before.records.filter(r => !after.records.some(x => x.id === r.id));
    const deletedRecords = [...new Set([...(head.deletedRecords || []), ...removed.map(r => r.id)])];
    const chunks = await writeChunks(head.id, after);
    await store.transaction(async tx => {
      const current = await tx.get('people', head.id);
      const permission = await tx.get('memberships', id('membership', head.familyId + ':' + userId));
      if (!permission || permission.role === 'viewer') failure('FORBIDDEN', '没有删除权限');
      if (current.revision !== head.revision || current.purgeRecord) failure('CONFLICT', '资料已变化，请重新同步后删除');
      await tx.set('people', head.id, { ...current, chunks, deletedRecords, revision: head.revision + 1,
        nodeCount: after.events.filter(e => e.status === 'confirmed').length, updatedAt: Date.now(),
        purgeRecord: { recordId: data.recordId, assets: [...new Set(removed.map(r => r.audioAssetId).filter(Boolean))] } });
    });
    await finishDeletion(head.id);
    return { manifest: manifest(await store.get('people', head.id)) };
  }

  async function maintenance() {
    const cursor = await store.get('maintenance', 'backup_cursor') || {}, page = await store.scan('people', cursor.after || '', 20);
    const results = [];
    for (const head of page) { try { await backup(head); results.push({ personId: head.id, ok: true }); } catch (e) { await store.set('maintenance', 'backup_error_' + head.id, { personId: head.id, revision: head.revision, failedAt: Date.now() }); results.push({ personId: head.id, ok: false }); } }
    // 单份坏资料不会阻塞其他家族；下一轮扫描重试，失败索引供管理员排查。
    await store.set('maintenance', 'backup_cursor', { after: page.length === 20 ? page[page.length - 1].id : '', updatedAt: Date.now(), failures: results.filter(x => !x.ok).length });
    return { results };
  }
  async function handle(context, data) {
    const userId = authId(context);
    if (!data || typeof data.action !== 'string') failure('VALIDATION_ERROR', '缺少请求类型');
    // expectedUser 仅用于阻止切换账号后的旧请求；授权仍以微信上下文为准。
    if (data.action !== 'login' && data.expectedUser && data.expectedUser !== userId) failure('AUTH_CHANGED', '微信账号已变化，请重新登录，原账号草稿仍保留');
    if (data.action === 'login') return login(userId, context);
    if (data.action === 'catalog') return catalog(userId);
    if (data.action === 'completeOnboarding') return completeOnboarding(userId, data);
    if (data.action === 'createFamily') return createFamily(userId, data);
    if (data.action === 'setRelation') return setRelation(userId, data);
    if (data.action === 'createPerson') return createPerson(userId, data);
    if (data.action === 'manifest') return { manifest: manifest((await access(userId, data.personId)).head) };
    if (data.action === 'chunks') {
      const { head } = await access(userId, data.personId);
      if (!Array.isArray(data.ids) || data.ids.length > 8 || data.ids.some(x => typeof x !== 'string' || !x.startsWith(head.id + '_') || !/^[a-zA-Z0-9_]{40,140}$/.test(x))) failure('FORBIDDEN', '只能读取当前人物的有效材料');
      return { chunks: await Promise.all(data.ids.map(async key => { const chunk = await store.get('chunks', key); if (!head.chunks.includes(key) || !chunk || chunk.personId !== head.id) failure('CLOUD_DATA_ERROR', '材料缺失'); return { id: key, text: chunk.text }; })) };
    }
    if (data.action === 'deleteRecord') return deleteRecord(userId, data);
    if (data.action === 'mutate') return mutate(userId, data);
    if (data.action === 'importLegacy') return importLegacy(userId, data);
    if (data.action === 'restore') return restore(userId, data);
    if (data.action === 'backup') { const { head, member } = await access(userId, data.personId); if (member.role === 'viewer') failure('FORBIDDEN', '没有备份权限'); return { backup: await backup(head) }; }
    if (data.action === 'backups') { const { head } = await access(userId, data.personId); return { backups: (await store.list('backups', { personId: head.id }, 30)).map(({ id, revision, nodeCount, preservedAt }) => ({ id, revision, nodeCount, preservedAt })) }; }
    if (data.action === 'reserveAsset') return reserveAsset(userId, data);
    if (data.action === 'assetUploadTicket') return uploadTicket(userId, data, false);
    if (data.action === 'importUploadTicket') return uploadTicket(userId, data, true);
    if (data.action === 'finalizeAsset') return finalizeAsset(userId, data);
    if (data.action === 'assetURL') { const asset = await authorizedAsset(userId, data.assetId); return { url: await media.url(asset.fileID), fileID: asset.fileID, size: asset.size }; }
    if (data.action === 'extract') return extract(userId, data);
    if (data.action === 'guide') return guide(userId, data);
    if (data.action === 'transcribe') {
      const asset = await authorizedAsset(userId, data.assetId), cacheId = id('asr', asset.id + ':' + asset.sha256 + ':' + ai.version);
      return cachedAI(userId, asset.personId, cacheId, async () => ({ text: await ai.transcribe(await media.download(asset.fileID)) }));
    }
    if (data.action === 'health') return { available: true, aiConfigured: ai.configured, capabilities: { transcribe: ai.configured, extract: ai.configured }, extractVersion: ai.extractVersion || ai.version };
    if (data.action === 'history') { const { head } = await access(userId, data.personId); return { versions: (await store.list('history', { id: head.id }, 30)).map(x => ({ revision: x.revision, nodeCount: x.nodeCount, preservedAt: x.preservedAt })) }; }
    failure('NOT_FOUND', '接口不存在');
  }
  return { handle, stateFor, access, writeChunks, maintenance };
}
module.exports = { createService, pack, hash, id };
