const { catalog: readCatalog } = require('./catalog');
const { treeCatalog, connectRelative, replacePlaceholder } = require('./familyTree');
const { timeContext } = require('./ai/relativeTime');
const { storyEdit, canContribute, canDeleteContribution } = require('./shared/services/contribution');
const { permissionFor, storyOwner } = require('./permissions');
const { createCollaboration } = require('./collaboration');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { validateSnapshot } = require('./snapshot');
const { applyOperation, clone, failure } = require('./shared/services/operations');
const { removeRecords } = require('./shared/services/recordDeletion');
const { initial } = require('./shared/services/repository');
const { GuideInput, validateGuideReply } = require('./ai/guide');
const { storyContext, storyRevision } = require('./shared/services/storyLinks');
const { revisionTarget, editableFields } = require('./shared/services/storyRevision');
const { applyRevisionReply } = require('./ai/revise');
const { createReminders } = require('./reminders');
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
  async function availableFamily(tx, familyId) {
    const family = await tx.get('families', familyId);
    if (!family || family.mergedInto || family.mergeLock) failure('CONFLICT', '家庭变更中，请稍后重新选择人物');
    return family;
  }
  async function access(userId, personId, deleting = false) {
    if (!validId(personId)) failure('VALIDATION_ERROR', '人物标识不正确');
    const head = await store.get('people', personId);
    if (!head || head.mergedPersonId) failure('NOT_FOUND', '人物不存在或已合并');
    await availableFamily(store, head.familyId);
    const member = await store.get('memberships', id('membership', head.familyId + ':' + userId));
    if (!member) failure('FORBIDDEN', '你没有访问这个家族的权限');
    const permission = permissionFor(member, head, userId);
    if (permission === 'none') failure('FORBIDDEN', '尚未获得这位家人的记忆权限');
    if (head.purgeRecord && !deleting) failure('DELETE_PENDING', '正在同步删除记录，请稍后重试');
    return { head, member: { ...member, permission, storyOwner: storyOwner(member, head, userId), role: permission === 'view' ? 'viewer' : 'editor' } };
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
  const catalog = userId => readCatalog(store, id, userId);
  const audit = require('./auditLog').createAuditLog({ store, id });
  const collaboration = createCollaboration(store, media, id, validId, catalog, audit);
  const feedback = require("./storyFeedback").storyActions({ store, media, access, stateFor, id, validId });
  const governance = require('./familyGovernance').createGovernance({ store, id, media, audit });
  const merges = require('./familyMerges').createMerges({ store, id, governance, stateFor, writeChunks, audit });
  const reminders = createReminders({ store, access, stateFor, media, id });
  const opening = require('./opening').createOpening({ store, access, stateFor, commentNotifications: feedback.commentNotifications, id, validId });
  const privateMemo = require('./privateMemo').createPrivateMemo({ store, id, audit });
  const moments = require('./moments').createMoments({ store, media, access, id, validId, audit });
  const voiceBox = require('./voiceBox').createVoiceBox({ store, media, access, id, validId, audit });
  const memorials = require('./memorials').createMemorials({ store, media, ai, access, id, validId, audit });
  const familyHall = require('./familyHall').createFamilyHall({ store, media, ai, governance, id, validId, audit });
  const partnerLinks = require('./partnerLinks').createPartnerLinks({ store, governance, id, validId, audit });
  async function login(userId, context, data) {
    const previous = await store.get('users', userId);
    let phone;
    if (!previous || !previous.phoneVerifiedAt) {
      if (typeof data.phoneCode !== 'string' || !data.phoneCode || data.phoneCode.length > 512) failure('PHONE_REQUIRED', '请授权微信手机号后登录');
      let result;
      try { result = await media.getPhoneNumber(data.phoneCode); }
      catch (e) { failure('PHONE_VERIFY_FAILED', '手机号验证失败，请重新授权登录'); }
      phone = result && (result.phoneInfo || result.phone_info);
      const watermark = phone && phone.watermark;
      if (!phone || !/^\+?[0-9]{5,20}$/.test(phone.phoneNumber || phone.phone_number || phone.purePhoneNumber || '') || !watermark || watermark.appid !== context.APPID) failure('PHONE_VERIFY_FAILED', '手机号验证失败，请重新授权登录');
    }
    await store.transaction(async tx => {
      const existing = await tx.get('users', userId);
      // 身份只取自微信云调用上下文，旧账号沿用原 ID 和家族关联。
      await tx.set('users', userId, {
        ...(existing || { id: userId, familyIds: [], createdAt: Date.now() }),
        appid: context.APPID, openid: context.OPENID, lastLoginAt: Date.now(),
        ...(phone ? { phoneNumber: phone.phoneNumber || phone.phone_number || phone.purePhoneNumber, phoneVerifiedAt: Date.now() } : {})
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
      await tx.set('families', familyId, { id: familyId, adminId: userId, name, personIds: [], createdAt: Date.now() });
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
    const person = applyOperation(initial(), { id: 'first_profile', method: 'savePerson', args: [{ name: data.personName, gender: data.gender || '', birthDate: data.birthDate || String(data.birthYear || ''), birthYear: data.birthYear || '', bio: '' }] }).state.person;
    person.id = personId;
    await store.transaction(async tx => {
      const user = await tx.get('users', userId);
      if (!user) failure('LOGIN_REQUIRED', '请先通过微信登录');
      // 同一微信账号首次建档有固定标识：响应丢失、重复点击、两设备并发均不重复创建。
      if (user.onboarding) return;
      if ((user.familyIds || []).length) failure('VALIDATION_ERROR', '你已有家族档案，请刷新后选择家人');
      const now = Date.now();
      await tx.set('families', familyId, { id: familyId, adminId: userId, name, personIds: [personId], createdAt: now });
      await tx.set('memberships', id('membership', familyId + ':' + userId), { familyId, userId, role: 'owner', personId });
      await tx.set('people', personId, { id: personId, familyId, ownerId: userId, claimedBy: userId, person, revision: 0, chunks: [], nodeCount: 0, updatedAt: now });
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
      const family = await tx.get('families', data.familyId);
      requireTreeAdmin(family, member, userId);
      if (await tx.get('people', personId)) return;
      if (family.personIds.length >= 1000) failure('PERSON_LIMIT', '家族人物较多，请联系管理员扩容');
      await tx.set('people', personId, { id: personId, familyId: family.id, ownerId: userId, person: checked, revision: 0, chunks: [], nodeCount: 0, updatedAt: Date.now() });
      if (data.relation) {
        const { target, label, kind, placeholderId } = data.relation;
        Object.assign(family, treeCatalog(family));
        if (placeholderId) {
          if (!family.treePlaceholders.some(p => p.id === placeholderId)) failure('CONFLICT', '该位置已补全，请刷新族谱');
          replacePlaceholder(family, placeholderId, personId);
        } else {
          if (!family.personIds.includes(target)) failure('VALIDATION_ERROR', '请选择本家庭中的家人');
          connectRelative(family, personId, target, label, { kind, gender:checked.gender });
        }
      }
      family.personIds.push(personId); await tx.set('families', family.id, family);
      await audit.record(tx, { familyId: family.id, personId, scope: 'family', actorId: userId, action: 'person_created', summary: '新建了家人档案「' + checked.name + '」' });
    });
    return { personId, ...(await catalog(userId)) };
  }
  async function updateIdentity(userId, data) {
    const head = await store.get('people', data.personId), name = String(data.name || '').trim();
    const identityMember = head && await store.get('memberships', id('membership', head.familyId + ':' + userId));
    if (!head || !identityMember || (head.claimedBy ? head.claimedBy !== userId : identityMember.personId !== head.id)) failure('FORBIDDEN', '只能修改本人称呼');
    if (!name || name.length > 30) failure('VALIDATION_ERROR', '姓名请填写 1–30 字');
    const state = await stateFor(head); state.person.name = name;
    const chunks = await writeChunks(head.id, state);
    await store.transaction(async tx => {
      const current = await tx.get('people', head.id), member = await tx.get('memberships', id('membership', head.familyId + ':' + userId));
      await availableFamily(tx, head.familyId);
      if (!member || (current.claimedBy ? current.claimedBy !== userId : member.personId !== head.id)) failure('FORBIDDEN', '身份已变更');
      if (current.revision !== head.revision || current.purgeRecord) failure('CONFLICT', '档案已更新，请重试');
      await tx.set('history', head.id + '_r' + head.revision, { ...head, preservedAt: Date.now() });
      await tx.set('people', head.id, { ...current, person: state.person, chunks, revision: head.revision + 1, updatedAt: Date.now() });
    }); return catalog(userId);
  }
  function requireTreeAdmin(family, member, userId) {
    if (!family || !member || (family.adminId ? family.adminId !== userId : member.role !== 'owner')) failure('FORBIDDEN', '只有家庭管理员可以修改族谱');
    if (family.mergedInto || family.mergeLock) failure('CONFLICT', '家庭合并中，请刷新后重试');
  }
  async function setRelation(userId, data) {
    const { familyId, source, target, label, kind, otherId, edgeId } = data;
    if (!validId(familyId)) failure('VALIDATION_ERROR', '家庭标识不正确');
    await store.transaction(async tx => {
      const member = await tx.get('memberships', id('membership', familyId + ':' + userId));
      const family = await tx.get('families', familyId);
      requireTreeAdmin(family, member, userId);
      Object.assign(family, treeCatalog(family));
      if (data.remove) {
        if (!family.edges.some(e => e.id === edgeId)) failure('NOT_FOUND', '这条关系已变更，请刷新');
        family.edges = family.edges.filter(e => e.id !== edgeId);
      } else {
        if (source === target || !family.personIds.includes(source) || !family.personIds.includes(target)) failure('VALIDATION_ERROR', '请选择本家庭两个不同的人');
        if (otherId && !family.otherRelations.some(r => r.id === otherId && [r.source,r.target].includes(source))) failure('CONFLICT', '待挂接关系已变更');
        connectRelative(family, source, target, label, { kind });
        if (otherId) family.otherRelations = family.otherRelations.filter(r => r.id !== otherId);
      }
      await tx.set('families', familyId, family);
      await audit.record(tx, { familyId, scope: 'family', actorId: userId, action: data.remove ? 'relation_removed' : 'relation_added', summary: data.remove ? '移除了族谱中的一条亲属关系' : '更新了族谱亲属关系（' + (label || '关联') + '）' });
    });
    return catalog(userId);
  }
  async function mutate(userId, data) {
    const { head, member } = await access(userId, data.personId);
    const op = data.operation;
    if (!op || !validId(op.id) || !Array.isArray(op.args) || Buffer.byteLength(JSON.stringify(op)) > 300 * 1024) failure('INVALID_OPERATION', '同步操作过大或格式不正确');
    const receiptId = id('receipt', head.id + ':' + op.id), digest = hash(JSON.stringify(op));
    const oldReceipt = await store.get('receipts', receiptId);
    if (oldReceipt) { if (oldReceipt.digest !== digest || oldReceipt.userId !== userId) failure('OPERATION_REUSED', '同步标识已被其他内容使用'); if (oldReceipt.retired && oldReceipt.retired.length) await feedback.purgeEvents(head.id, oldReceipt.retired); return { manifest: manifest(head), appliedRevision: oldReceipt.revision }; }
    if (head.revision !== data.baseRevision) failure('CONFLICT', '云端资料已在其他设备更新，请查看同步冲突');
    const before = await stateFor(head);
    const editingStory = storyEdit(op.method, op.args, before);
    if (editingStory ? !member.storyOwner : member.role === 'viewer') failure('FORBIDDEN', '没有修改这篇故事的权限');
    const personalInterview = member.permission === 'contribute' && member.storyOwner &&
      (op.method === 'confirmBatch' && before.batches.some(b => b.id === op.args[0] && (head.recordAuthors || {})[b.recordId] === userId) ||
       op.method === 'setInterviewStage' && op.args[1] === 'completed' && (head.recordAuthors || {})[op.args[0]] === userId);
    if (!editingStory && !personalInterview && member.permission === 'contribute' && !canContribute(before, op.method, op.args, Object.keys(head.recordAuthors || {}).filter(k => head.recordAuthors[k] === userId))) failure('FORBIDDEN', '只能新增记录或修改自己未入馆的记录');
    if (op.method === 'attachAudio') {
      const asset = await store.get('assets', op.args[3]);
      if (!asset || asset.kind === 'photo' || asset.personId !== head.id || asset.userId !== userId || asset.status !== 'ready' || asset.fileID !== op.args[1]) failure('INVALID_ASSET', '原声尚未完成云端校验，请重新同步');
    }
    if (op.method === 'attachPhoto') {
      const photo = op.args[1], asset = photo && await store.get('assets', photo.assetId);
      if (!asset || asset.kind !== 'photo' || asset.personId !== head.id || asset.userId !== userId || asset.status !== 'ready' || asset.fileID !== photo.fileID) failure('INVALID_ASSET', '照片尚未完成云端校验');
    }
    if (op.method === 'attachAttachment') {
      const att = op.args[1], asset = att && await store.get('assets', att.assetId);
      if (!asset || asset.kind !== att.kind || asset.personId !== head.id || asset.userId !== userId || asset.status !== 'ready' || asset.fileID !== att.fileID) failure('INVALID_ASSET', '附件尚未完成云端校验');
    }
    const after = applyOperation(before, op).state;
    if (!after.person || after.person.id !== head.id) failure('INVALID_OPERATION', '操作不能改变人物归属');
    const recordAuthors = { ...(head.recordAuthors || {}) };
    for (const record of after.records) if (!before.records.some(r => r.id === record.id)) recordAuthors[record.id] = userId;
    const count = after.events.filter(e => e.status === 'confirmed').length;
    if (count > 100) failure('NODE_LIMIT', '每位成员最多 100 个有效节点');
    const retired = before.events.filter(e => e.status === 'confirmed' && !after.events.some(a => a.id === e.id && a.status === 'confirmed')).map(e => e.id);
    const publications = op.method === 'confirmBatch' ? await feedback.newStoryNotices(head,userId,before,after) : [];
    const chunks = await writeChunks(head.id, after), next = Object.assign({}, head, { chunks, recordAuthors, person: after.person, nodeCount: count, revision: head.revision + 1, updatedAt: Date.now() });
    await store.transaction(async tx => {
      const current = await tx.get('people', head.id), receipt = await tx.get('receipts', receiptId);
      const permission = await tx.get('memberships', id('membership', head.familyId + ':' + userId));
      await availableFamily(tx, head.familyId);
      const currentPermission = permissionFor(permission, current, userId);
      if ((editingStory || personalInterview) && !storyOwner(permission, current, userId)) failure('FORBIDDEN', '故事归属已变化');
      if (currentPermission !== member.permission) failure('FORBIDDEN', '档案权限已变更');
      if (receipt) { if (receipt.digest !== digest || receipt.userId !== userId) failure('OPERATION_REUSED', '同步标识重复'); return; }
      if (current.purgeRecord) failure('DELETE_PENDING', '记录正在删除，请稍后重试');
      if (current.revision !== head.revision) failure('CONFLICT', '云端资料已更新，本机修改仍保留');
      await tx.set('history', head.id + '_r' + head.revision, { ...head, preservedAt: Date.now() });
      await tx.set('people', head.id, next);
      for (const row of publications) await tx.set('storyNotices',row.id,row);
      const promptId = op.method === 'appendGuidedAnswer' && op.args[5];
      if (validId(promptId)) {
        const prompt = await tx.get('prompts', promptId);
        if (prompt && prompt.personId === head.id && prompt.kind === 'question' && prompt.pending) await tx.set('prompts', promptId, { ...prompt, pending: false });
      }
      await tx.set('receipts', receiptId, { userId, personId: head.id, digest, retired, revision: next.revision, createdAt: Date.now() });
      const auditSummaryMap = {
        savePerson: '更新了人物资料档案',
        confirmBatch: '确认并入馆了新故事',
        updateEvent: '修改了已入馆故事',
        withdrawEvent: '撤回了一篇已入馆故事'
      };
      if (auditSummaryMap[op.method]) {
        await audit.record(tx, { familyId: head.familyId, personId: head.id, scope: 'archive', actorId: userId, action: op.method, summary: auditSummaryMap[op.method] });
      }
    });
    if (retired.length) await feedback.purgeEvents(head.id, retired);
    return { manifest: manifest(await store.get('people', head.id)), appliedRevision: next.revision, replayVersion: 1 };
  }
  async function reserveAsset(userId, data) {
    const { head, member } = await access(userId, data.personId);
    const kind = ['photo', 'audio', 'video', 'document'].includes(data.kind) ? data.kind : 'audio';
    const allowViewerPhoto = member.role === 'viewer' && kind === 'photo' && (member.storyOwner || data.forFamilyHall || data.forMoment);
    if ((member.role === 'viewer' && !allowViewerPhoto) || !validId(data.uploadId)) failure('FORBIDDEN', '无法上传这份素材');
    const assetId = id('asset', head.id + ':' + userId + ':' + data.uploadId), old = await store.get('assets', assetId);
    if (old) return old;
    const extMap = { photo: '.jpg', audio: '.mp3', video: '.mp4', document: '.bin' };
    const asset = { id: assetId, personId: head.id, familyId: head.familyId, userId, kind, fileName: String(data.fileName || '').slice(0, 120), cloudPath: 'life/' + userId + '/' + head.id + '/' + assetId + extMap[kind], status: 'pending', createdAt: Date.now() };
    return store.transaction(async tx => {
      await availableFamily(tx, head.familyId);
      const prior = await tx.get('assets', assetId);
      if (prior) return prior;
      await tx.set('assets', assetId, asset);
      return asset;
    });
  }
  async function finalizeAsset(userId, data) {
    const asset = await store.get('assets', data.assetId);
    if (!asset || asset.userId !== userId) failure('FORBIDDEN', '素材不属于当前账号');
    const { member } = await access(userId, asset.personId);
    if (member.role === 'viewer' && !(asset.kind === 'photo' && (member.storyOwner || data.forFamilyHall || data.forMoment))) failure('FORBIDDEN', '没有归档素材的权限');
    if (asset.status === 'ready') { if (asset.fileID !== data.fileID && asset.sourceFileID !== data.fileID) failure('INVALID_ASSET', '已完成的素材不能替换'); return asset; }
    if (typeof data.fileID !== 'string' || !media.matches(data.fileID, asset.cloudPath)) failure('INVALID_ASSET', '素材路径或云环境不正确');
    const buffer = await media.download(data.fileID);
    let extension = 'mp3';
    if (asset.kind === 'photo') {
      if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > 10 * 1024 * 1024) failure('INVALID_ASSET', '照片大小不能超过 10MB');
      extension = buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255 ? 'jpg' : buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'png' : buffer.subarray(0,4).toString() === 'RIFF' && buffer.subarray(8,12).toString() === 'WEBP' ? 'webp' : '';
      if (!extension) failure('INVALID_ASSET', '请选择 JPG、PNG 或 WebP 照片');
    } else if (asset.kind === 'video') {
      if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > 30 * 1024 * 1024) failure('INVALID_ASSET', '视频大小不能超过 30MB');
      const hasFtyp = buffer.length >= 12 && buffer.subarray(4, 8).toString() === 'ftyp';
      if (!hasFtyp) failure('INVALID_ASSET', '请选择 MP4 或 MOV 格式视频');
      extension = 'mp4';
    } else if (asset.kind === 'document') {
      if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > 15 * 1024 * 1024) failure('INVALID_ASSET', '文档大小不能超过 15MB');
      const head4 = buffer.subarray(0, 4);
      if (head4.toString() === '%PDF') extension = 'pdf';
      else if (head4[0] === 80 && head4[1] === 75 && head4[2] === 3 && head4[3] === 4) extension = 'docx';
      else if (head4[0] === 208 && head4[1] === 207 && head4[2] === 17 && head4[3] === 224) extension = 'doc';
      else extension = 'txt';
    } else {
      const isMp3 = buffer.subarray(0, 3).toString() === 'ID3' || (buffer[0] === 255 && (buffer[1] & 224) === 224);
      const isWav = buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WAVE';
      const isM4a = buffer.length >= 12 && buffer.subarray(4, 8).toString() === 'ftyp';
      if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > 10 * 1024 * 1024 || !(isMp3 || isWav || isM4a)) failure('INVALID_AUDIO', '原声格式或大小不正确');
      extension = isWav ? 'wav' : isM4a ? 'm4a' : 'mp3';
    }
    const sha256 = hash(buffer);
    // 校验后的原声复制到客户端不可写的区域，防止上传者后续替换来源。
    const fileID = await media.upload('life-private/' + asset.familyId + '/' + asset.personId + '/' + asset.id + '.' + extension, buffer);
    Object.assign(asset, { status: 'ready', fileID, sourceFileID: data.fileID, size: buffer.length, sha256, verifiedAt: Date.now() });
    await store.transaction(async tx => {
      await availableFamily(tx, asset.familyId);
      const prior = await tx.get('assets', asset.id);
      if (!prior || prior.familyId !== asset.familyId || prior.personId !== asset.personId) failure('CONFLICT', '人物已变更，请重新同步');
      await tx.set('assets', asset.id, asset);
    });
    if (media.remove) { try { await media.remove(data.fileID); } catch (ignored) {} }
    return asset;
  }
  async function uploadTicket(userId, data, importing) {
    if (importing) {
      const { head, member } = await access(userId, data.personId);
      if (member.permission !== 'owner' || !validId(data.requestId)) failure('FORBIDDEN', '无法上传迁移资料');
      if (head.revision !== 0) failure('IMPORT_TARGET_USED', '迁移目标已存在资料，请使用一个新人物');
      return media.ticket('life-imports/' + userId + '/' + head.id + '/' + data.requestId + '.json');
    }
    const asset = await store.get('assets', data.assetId);
    if (!asset || asset.userId !== userId) failure('FORBIDDEN', '素材不属于当前账号');
    const { member } = await access(userId, asset.personId);
    if ((member.role === 'viewer' && !(asset.kind === 'photo' && (member.storyOwner || data.forFamilyHall || data.forMoment))) || asset.status !== 'pending') failure('FORBIDDEN', '已归档原声不能重新上传');
    // 凭证仅授权这一个暂存对象；绝不签发归档区或备份区的写权限。
    return media.ticket(asset.cloudPath);
  }
  async function authorizedAsset(userId, assetId) {
    const asset = await store.get('assets', assetId);
    if (!asset || asset.status !== 'ready') failure('NOT_FOUND', '云端素材尚不可用');
    await access(userId, asset.personId); return asset;
  }
  async function extract(userId, data) {
    const { head, member } = await access(userId, data.personId); if (member.role === 'viewer') failure('FORBIDDEN', '只有协作编辑者可以整理故事'); const state = await stateFor(head);
    const record = state.records.find(x => x.id === data.recordId);
    if (!record || record.inputVersion !== data.inputVersion || record.currentText !== data.text) failure('STALE_INPUT', '正文已变化，请重新同步后提取');
    if (member.permission === 'contribute' && !canContribute(state, 'storeBatch', [record.id], Object.keys(head.recordAuthors || {}).filter(k => head.recordAuthors[k] === userId))) failure('FORBIDDEN', '只能整理自己的未入馆记录');
    const input = { ...(record.guidance ? { interview: { theme: record.guidance.theme || '', messages: record.guidance.messages.filter(m => !m.kind || m.role === 'assistant').map(m => ({ role: m.role, content: m.content })) } } : {}), text: record.currentText, inputVersion: record.inputVersion, timeContext: timeContext(record), person: { name: state.person.name, birthYear: state.person.birthYear, bio: state.person.bio } };
    const cacheId = id('ai', head.id + ':' + record.id + ':' + hash(JSON.stringify(input)) + ':' + (ai.extractVersion || ai.version));
    return cachedAI(userId, head.id, cacheId, async () => {
      const events = await ai.extract(input);
      if (input.interview && events.length !== 1) {
        const first = events[0];
        return { inputVersion: input.inputVersion, events: [{
          title: first ? first.title : record.currentText.slice(0, 32), type: first ? first.type : '回忆',
          summary: record.currentText, evidenceQuote: record.currentText.slice(0, 200),
          time: first ? first.time : require('./shared/utils/events').emptyTime(),
          location: first ? first.location : null, people: [...new Set(events.flatMap(e => e.people))].slice(0, 30),
          issues: ['请核对故事的标题与发生时间']
        }] };
      }
      return { events, inputVersion: input.inputVersion };
    });
  }
  async function reviseCard(userId, data) {
    const { head, member } = await access(userId, data.personId);
    if (!['owner', 'contribute'].includes(member.permission)) failure('FORBIDDEN', '没有编辑这张故事卡的权限');
    const state = await stateFor(head);
    const batch = state.batches.find(b => b.id === data.batchId);
    const record = state.records.find(r => r.id === data.recordId);
    if (!batch || !record || !record.guidance || record.correction || batch.recordId !== record.id || batch.confirmedAt ||
        batch.inputVersion !== record.inputVersion || batch.inputTextSnapshot !== record.currentText) failure('STALE_INPUT', '故事卡片已变化，请重新打开');
    if (member.permission === 'contribute' && !canContribute(state, 'saveCandidates', [batch.id], Object.keys(head.recordAuthors || {}).filter(k => head.recordAuthors[k] === userId))) failure('FORBIDDEN', '只能修改自己的未入馆记录');
    const part = batch.candidates.find(c => c.id === data.candidateId);
    if (!part || typeof data.instruction !== 'string' || !data.instruction.trim() || data.instruction.length > 10000) failure('VALIDATION_ERROR', '请选择故事并填写修改内容');
    const input = { current: editableFields(part), instruction: data.instruction, draftStory: true };
    const cacheId = id('card', head.id + ':' + batch.id + ':' + part.id + ':' + hash(JSON.stringify(input)) + ':' + (ai.reviseVersion || ai.version));
    return cachedAI(userId, head.id, cacheId, async () => ({
      ...applyRevisionReply(await ai.revise(input), part, batch.inputTextSnapshot), before: input.current
    }));
  }
  async function revise(userId, data) {
    const { head, member } = await access(userId, data.personId);
    if (!member.storyOwner) failure('FORBIDDEN', '只有故事本人可以修改');
    const state = await stateFor(head), record = state.records.find(r => r.id === data.recordId);
    const instruction = data.instruction;
    if (!record || !record.correction || record.correction.appliedAt || typeof instruction !== 'string' || !instruction.trim() || instruction.length > 10000) failure('VALIDATION_ERROR', '请先写下或说出修改要求');
    const { event, part } = revisionTarget(state, record.correction);
    if (storyRevision(event) !== data.revision) failure('STALE_INPUT', '故事已变化，请重新生成');
    const input = { current: editableFields(part), instruction };
    const cacheId = id('revise', head.id + ':' + record.id + ':' + storyRevision(event) + ':' + hash(JSON.stringify(input)) + ':' + (ai.reviseVersion || ai.version));
    return cachedAI(userId, head.id, cacheId, async () => ({ ...applyRevisionReply(await ai.revise(input), part, state.batches.find(b => b.id === part.batchId).inputTextSnapshot), revision: storyRevision(event), instruction }));
  }
  async function draftBio(userId, data) {
    const { head, member } = await access(userId, data.personId);
    if (member.permission !== 'owner' && !member.storyOwner) failure('FORBIDDEN', '只有本人或档案管理人可以草拟生平');
    const state = await stateFor(head);
    const stories = (state.events || [])
      .filter(e => e.status === 'confirmed')
      .map(e => ({ title: e.title, time: e.time && e.time.raw || '', location: e.location || '', summary: e.summary, isMilestone: !!e.isMilestone }))
      .slice(0, 40);
    if (!stories.length) failure('VALIDATION_ERROR', '请先积累至少一篇入馆故事后再草拟生平');
    const p = state.person || head.person;
    const input = {
      person: {
        name: p.name,
        gender: p.gender || '',
        birthDate: p.birthDate || String(p.birthYear || ''),
        deathDate: p.deathDate || String(p.deathYear || ''),
        birthPlace: p.birthPlace || '',
        occupation: p.occupation || '',
        identityTags: p.identityTags || []
      },
      stories
    };
    const cacheId = id('bio', head.id + ':' + hash(JSON.stringify(input)) + ':' + (ai.version || 'v1'));
    return cachedAI(userId, head.id, cacheId, async () => {
      if (ai && ai.draftBio) return { bio: await ai.draftBio(input) };
      // Deterministic grounded fallback when AI key is not set
      const lifeSpan = p.birthDate ? (p.deathDate ? p.birthDate + '—' + p.deathDate : p.birthDate + '出生') : '';
      const intro = [p.name, lifeSpan, p.birthPlace ? '生于' + p.birthPlace : '', p.occupation ? '曾从事' + p.occupation : '']
        .filter(Boolean)
        .join('，');
      const highlights = stories.slice(0, 5).map(s => (s.time ? s.time + '，' : '') + s.title).join('；');
      return { bio: (intro ? intro + '。' : '') + (highlights ? '一生中留下的重要片段包括：' + highlights + '。' : '') };
    });
  }
  async function guide(userId, data) {
    const { head, member } = await access(userId, data.personId);
    if (member.role === 'viewer') failure('FORBIDDEN', '此账号只有查看权限');
    const state = await stateFor(head), record = state.records.find(r => r.id === data.recordId);
    if (!record || !record.guidance || record.guidance.version !== data.guidanceVersion) failure('STALE_INPUT', '对话已变化，请同步后继续');
    if (member.permission === 'contribute' && !canContribute(state, 'appendGuidedQuestion', [record.id], Object.keys(head.recordAuthors || {}).filter(k => head.recordAuthors[k] === userId))) failure('FORBIDDEN', '只能继续自己的未入馆记录');
    if (!record.guidance.smart) failure('VALIDATION_ERROR', '请先开启这段讲述的智能追问');
    const target = record.targetEventId && state.events.find(e => e.id === record.targetEventId && e.status === 'confirmed');
    const input = GuideInput.parse({ stage: record.guidance.stage || 'time_place', theme: record.guidance.theme || '', ...(record.guidance.comment ? { comment: record.guidance.comment.text } : {}), ...(target ? { story: storyContext(target) } : {}), timeContext: timeContext(record), person: { name: state.person.name, birthYear: state.person.birthYear, bio: state.person.bio }, topic: record.guidance.topic, guidanceVersion: record.guidance.version, messages: record.guidance.messages.map(m => ({ role: m.role, content: m.content })) });
    const cacheId = id('guide', head.id + ':' + record.id + ':' + hash(JSON.stringify(input)) + ':' + (ai.guideVersion || ai.version));
    return cachedAI(userId, head.id, cacheId, async () => ({ ...validateGuideReply(await ai.guide(input), input.stage), guidanceVersion: input.guidanceVersion }));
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
    const next = { ...head, ...extra, person: state.person, chunks, nodeCount: count, revision: head.revision + 1, reminderEpoch: (head.reminderEpoch || 0) + 1, updatedAt: Date.now() };
    await store.transaction(async tx => {
      const current = await tx.get('people', head.id), member = await tx.get('memberships', id('membership', head.familyId + ':' + userId));
      await availableFamily(tx, head.familyId);
      if (permissionFor(member, current, userId) !== 'owner') failure('FORBIDDEN', '没有编辑权限');
      if (current.purgeRecord) failure('DELETE_PENDING', '记录正在删除，请稍后重试');
      if (current.revision !== head.revision) failure('CONFLICT', '云端资料已变化，请重新同步后操作');
      await tx.set('history', head.id + '_r' + head.revision, { ...head, preservedAt: Date.now() });
      await tx.set('people', head.id, next);
      await tx.set('receipts', id('receipt', head.id + ':' + token), { userId, personId: head.id, digest: token, revision: next.revision, createdAt: Date.now() });
    });
    return { manifest: manifest(next) };
  }
  const recoverable = (head,revision) => !(head.excludedRevisions || []).some(([start,end]) => revision >= start && revision <= end);
  async function restore(userId, data) {
    const { head, member } = await access(userId, data.personId);
    if (member.permission !== 'owner' || !validId(data.requestId)) failure('FORBIDDEN', '没有恢复权限');
    const token = 'restore_' + data.requestId;
    if (await store.get('receipts', id('receipt', head.id + ':' + token))) return { manifest: manifest(head) };
    if (data.baseRevision !== head.revision) failure('CONFLICT', '云端资料已更新，请同步后重新选择版本');
    let state;
    if (data.backupId) {
      const item = await store.get('backups', data.backupId);
      if (!item || item.personId !== head.id || !recoverable(head,item.revision)) failure('FORBIDDEN', '备份不属于这个人物');
      const json = zlib.gunzipSync(await media.download(item.fileID), { maxOutputLength: 8 * 1024 * 1024 }).toString();
      if (hash(json) !== item.sha256) failure('CLOUD_DATA_ERROR', '备份校验失败');
      state = validateSnapshot(JSON.parse(json), head.id);
    } else {
      if (!Number.isSafeInteger(data.revision) || data.revision < 0) failure('VALIDATION_ERROR', '版本不正确');
      const previous = await store.get('history', head.id + '_r' + data.revision);
      if (!previous || !recoverable(head,data.revision)) failure('NOT_FOUND', '历史版本不存在');
      state = await stateFor(previous);
    }
    return replaceState(userId, head, state, token);
  }
  async function importLegacy(userId, data) {
    const { head, member } = await access(userId, data.personId);
    if (member.permission !== 'owner' || !validId(data.requestId)) failure('FORBIDDEN', '没有迁移权限');
    if (head.importId === data.requestId) return { manifest: manifest(head) };
    if (head.revision !== 0) failure('IMPORT_TARGET_USED', '迁移目标已存在资料，请使用一个新人物，原数据不会覆盖');
    const path = 'life-imports/' + userId + '/' + head.id + '/' + data.requestId + '.json';
    if (!media.matches(data.fileID, path)) failure('INVALID_SNAPSHOT', '迁移文件路径不正确');
    const buffer = await media.download(data.fileID);
    if (!Buffer.isBuffer(buffer) || buffer.length > 8 * 1024 * 1024) failure('INVALID_SNAPSHOT', '迁移资料超过 8MB');
    const input = JSON.parse(buffer.toString()), state = validateSnapshot(input.state, head.id);
    for (const r of state.records) {
      for (const photo of r.photos || []) {
        const asset = await authorizedAsset(userId, photo.assetId);
        if (asset.kind !== 'photo' || asset.personId !== head.id || asset.userId !== userId || asset.fileID !== photo.fileID) failure('INVALID_ASSET', '照片不属于迁移目标');
      }
      if (!r.audioPath) { delete r.audioAssetId; continue; }
      const mapping = input.audio && input.audio[r.id], asset = mapping && await authorizedAsset(userId, mapping.assetId);
      if (!asset || asset.personId !== head.id || asset.userId !== userId || asset.fileID !== mapping.fileID) failure('INVALID_ASSET', '旧录音尚未完整上传，原文件仍保留');
      r.audioPath = asset.fileID; r.audioAssetId = asset.id;
    }
    return replaceState(userId, head, state, 'import_' + data.requestId, { importId: data.requestId });
  }

  async function cleanInParallel(items, work) {
    let index = 0, failure;
    await Promise.all(Array.from({ length: Math.min(3, items.length) }, async () => {
      while (!failure && index < items.length) {
        const item = items[index++];
        try { await work(item); } catch (e) { failure = e; }
      }
    }));
    if (failure) throw failure;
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
    await feedback.purgeEvents(personId, job.eventIds);
    const retainedAssets = new Set((await stateFor(head)).records.flatMap(r => [r.audioAssetId, ...(r.photos || []).map(p => p.assetId), ...(r.attachments || []).map(a => a.assetId)]).filter(Boolean));
    // Rewrite each historical snapshot, retaining every other record.
    // 历史版本会共用内容哈希相同的块，必须顺序改写，避免事务写入同一文档。
    for (const old of await store.all('history', { id: personId })) {
      const original = await stateFor(old);
      original.records.filter(r => !ids.includes(r.id)).forEach(r => { if (r.audioAssetId) retainedAssets.add(r.audioAssetId); (r.photos || []).forEach(p => retainedAssets.add(p.assetId)); (r.attachments || []).forEach(a => retainedAssets.add(a.assetId)); });
      if (!original.records.some(r => ids.includes(r.id))) continue;
      const state = removeRecords(original, ids), chunks = await writeChunks(personId, state, true);
      state.records.forEach(r => { if (r.audioAssetId) retainedAssets.add(r.audioAssetId); (r.photos || []).forEach(p => retainedAssets.add(p.assetId)); (r.attachments || []).forEach(a => retainedAssets.add(a.assetId)); });
      const { _key, ...value } = old;
      await store.set('history', _key, { ...value, chunks, deletedRecords: ids, nodeCount: state.events.filter(e => e.status === 'confirmed').length });
    }
    await cleanInParallel(await store.all('backups', { personId }), async old => {
      const state = JSON.parse(zlib.gunzipSync(await media.download(old.fileID)).toString());
      if (!state.records.some(r => ids.includes(r.id))) return;
      removeRecords(state, ids);
      const json = JSON.stringify(state), digest = hash(json);
      // Overwrite the same private backup path, so retries cannot orphan an old copy.
      const path = old.fileID.replace(/^cloud:\/\/[^/]+\//, '');
      await media.upload(path, zlib.gzipSync(Buffer.from(json)));
      const { _key, ...value } = old;
      await store.set('backups', _key, { ...value, sha256: digest, nodeCount: state.events.filter(e => e.status === 'confirmed').length });
    });
    for (const assetId of job.assets) {
      if (retainedAssets.has(assetId)) continue;
      const asset = await store.get('assets', assetId);
      if (!asset) continue;
      for (const fileID of new Set([asset.fileID, asset.sourceFileID].filter(Boolean))) await media.remove(fileID);
      await store.remove('assets', assetId);
    }
    await cleanInParallel(await store.all('aiResults', { personId }), row => store.remove('aiResults', row._key));
    const keep = new Set(head.chunks);
    for (const old of await store.all('history', { id: personId })) old.chunks.forEach(key => keep.add(key));
    await cleanInParallel((await store.all('chunks', { personId })).filter(row => !keep.has(row._key)), row => store.remove('chunks', row._key));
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
    if (!['owner', 'contribute'].includes(member.permission)) failure('FORBIDDEN', '没有删除权限');
    if (!validId(data.recordId)) failure('VALIDATION_ERROR', '记录标识不正确');
    if (head.purgeRecord) {
      if (member.permission !== 'owner' && (head.recordAuthors || {})[data.recordId] !== userId) failure('FORBIDDEN', '只能删除自己的未入馆记录');
      await finishDeletion(head.id);
      return deleteRecord(userId, data);
    }
    if ((head.deletedRecords || []).includes(data.recordId)) {
      if (member.permission !== 'owner' && (head.recordAuthors || {})[data.recordId] !== userId) failure('FORBIDDEN', '没有删除权限');
      return { manifest: manifest(head) };
    }
    if (head.revision !== data.baseRevision) failure('CONFLICT', '资料已更新，请同步后重新删除');
    const before = await stateFor(head);
    if (!before.records.some(r => r.id === data.recordId)) failure('NOT_FOUND', '记录不存在');
    const permitted = (permission, head) => permission === 'owner' || (permission === 'contribute' && canDeleteContribution(before, data.recordId, Object.keys(head.recordAuthors || {}).filter(k => head.recordAuthors[k] === userId)));
    if (!permitted(member.permission, head)) failure('FORBIDDEN', '只能删除自己未入馆且未被其他记录引用的内容');
    const after = removeRecords(clone(before), [data.recordId]);
    const removed = before.records.filter(r => !after.records.some(x => x.id === r.id));
    const deletedRecords = [...new Set([...(head.deletedRecords || []), ...removed.map(r => r.id)])];
    const chunks = await writeChunks(head.id, after);
    await store.transaction(async tx => {
      const current = await tx.get('people', head.id);
      const permission = await tx.get('memberships', id('membership', head.familyId + ':' + userId));
      await availableFamily(tx, head.familyId);
      if (!permitted(permissionFor(permission, current, userId), current)) failure('FORBIDDEN', '删除权限已变更');
      if (current.revision !== head.revision || current.purgeRecord) failure('CONFLICT', '资料已变化，请重新同步后删除');
      await tx.set('people', head.id, { ...current, chunks, deletedRecords, revision: head.revision + 1,
        nodeCount: after.events.filter(e => e.status === 'confirmed').length, updatedAt: Date.now(),
        purgeRecord: { recordId: data.recordId, eventIds: before.events.filter(e => !after.events.some(a => a.id === e.id)).map(e => e.id), assets: [...new Set(removed.flatMap(r => [r.audioAssetId, ...(r.photos || []).map(p => p.assetId), ...(r.attachments || []).map(a => a.assetId)]).filter(Boolean))] } });
    });
    await finishDeletion(head.id);
    await reminders.clearInvalid(head.id);
    return { manifest: manifest(await store.get('people', head.id)) };
  }

  async function maintenance() {
    const cursor = await store.get('maintenance', 'backup_cursor') || {}, page = await store.scan('people', cursor.after || '', 20);
    const results = [];
    for (const head of page) { try { await backup(head); results.push({ personId: head.id, ok: true }); } catch (e) { await store.set('maintenance', 'backup_error_' + head.id, { personId: head.id, revision: head.revision, failedAt: Date.now(), errorCode: String(e.code || e.errCode || e.name || 'UNKNOWN'), errorMessage: String(e.message || '').slice(0,500) }); results.push({ personId: head.id, ok: false }); } }
    // 单份坏资料不会阻塞其他家族；下一轮扫描重试，失败索引供管理员排查。
    await store.set('maintenance', 'backup_cursor', { after: page.length === 20 ? page[page.length - 1].id : '', updatedAt: Date.now(), failures: results.filter(x => !x.ok).length });
    return { results };
  }
  async function handle(context, data) {
    const userId = authId(context);
    if (!data || typeof data.action !== 'string') failure('VALIDATION_ERROR', '缺少请求类型');
    // expectedUser 仅用于阻止切换账号后的旧请求；授权仍以微信上下文为准。
    if (data.action !== 'login' && data.expectedUser && data.expectedUser !== userId) failure('AUTH_CHANGED', '微信账号已变化，请重新登录，原账号草稿仍保留');
    if (data.action === 'login') return login(userId, context, data);
    const user = await store.get('users', userId);
    if (!user || !user.phoneVerifiedAt) failure('PHONE_REQUIRED', '请先完成微信手机号验证');
    if (Object.prototype.hasOwnProperty.call(opening, data.action)) return opening[data.action](userId, data);
    if (Object.prototype.hasOwnProperty.call(merges, data.action)) return merges[data.action](userId, data);
    if (Object.prototype.hasOwnProperty.call(governance.actions, data.action)) return governance.actions[data.action](userId, data);
    if (Object.prototype.hasOwnProperty.call(collaboration, data.action)) return collaboration[data.action](userId, data);
    if (Object.prototype.hasOwnProperty.call(audit.actions, data.action)) return audit.actions[data.action](userId, data);
    if (Object.prototype.hasOwnProperty.call(privateMemo.actions, data.action)) return privateMemo.actions[data.action](userId, data);
    if (Object.prototype.hasOwnProperty.call(moments.actions, data.action)) return moments.actions[data.action](userId, data);
    if (Object.prototype.hasOwnProperty.call(voiceBox.actions, data.action)) return voiceBox.actions[data.action](userId, data);
    if (Object.prototype.hasOwnProperty.call(memorials.actions, data.action)) return memorials.actions[data.action](userId, data);
    if (Object.prototype.hasOwnProperty.call(familyHall.actions, data.action)) return familyHall.actions[data.action](userId, data);
    if (Object.prototype.hasOwnProperty.call(partnerLinks.actions, data.action)) return partnerLinks.actions[data.action](userId, data);
    if (data.action === 'draftBio') return draftBio(userId, data);
    if (data.action === 'catalog') return catalog(userId);
    if (data.action === 'completeOnboarding') return completeOnboarding(userId, data);
    if (data.action === 'createFamily') return createFamily(userId, data);
    if (data.action === 'updateIdentity') return updateIdentity(userId, data);
    if (data.action === 'setRelation') return setRelation(userId, data);
    if (data.action === 'createPerson') return createPerson(userId, data);
    if (data.action === 'manifest') return { manifest: manifest((await access(userId, data.personId)).head) };
    if (data.action === 'chunks') {
      const { head } = await access(userId, data.personId);
      if (!Array.isArray(data.ids) || data.ids.length > 8) failure('FORBIDDEN', '只能读取当前人物的有效材料');
      return { chunks: await Promise.all(data.ids.map(async key => { const chunk = await store.get('chunks', key); if (!head.chunks.includes(key) || !chunk || chunk.personId !== head.id) failure('CLOUD_DATA_ERROR', '材料缺失'); return { id: key, text: chunk.text }; })) };
    }
    if (data.action === 'deleteRecord') return deleteRecord(userId, data);
    if (data.action === 'mutate') return mutate(userId, data);
    if (data.action === 'importLegacy') return importLegacy(userId, data);
    if (data.action === 'restore') return restore(userId, data);
    if (data.action === 'backup') { const { head, member } = await access(userId, data.personId); if (member.permission !== 'owner') failure('FORBIDDEN', '没有备份权限'); return { backup: await backup(head) }; }
    if (data.action === 'backups') { const { head } = await access(userId, data.personId); return { backups: (await store.list('backups', { personId: head.id }, 30)).filter(item => recoverable(head,item.revision)).map(({ id, revision, nodeCount, preservedAt }) => ({ id, revision, nodeCount, preservedAt })) }; }
    if (data.action === 'reserveAsset') return reserveAsset(userId, data);
    if (data.action === 'assetUploadTicket') return uploadTicket(userId, data, false);
    if (data.action === 'importUploadTicket') return uploadTicket(userId, data, true);
    if (data.action === 'finalizeAsset') return finalizeAsset(userId, data);
    if (data.action === 'assetURL') { const asset = await authorizedAsset(userId, data.assetId); return { url: await media.url(asset.fileID), fileID: asset.fileID, size: asset.size }; }
    if (data.action === 'extract') return extract(userId, data);
    if (data.action === 'guide') return guide(userId, data);
    if (data.action === 'reviseCard') return reviseCard(userId, data);
    if (data.action === 'revise') return revise(userId, data);
    if (data.action === 'reminderList') return reminders.list(userId, data);
    if (Object.prototype.hasOwnProperty.call(feedback.actions, data.action)) return feedback.actions[data.action](userId, data);
    if (data.action === 'notifications') {
      const [reminderRows, comments, stories, notices] = await Promise.all([reminders.notifications(userId), feedback.commentNotifications(userId), feedback.storyNotifications(userId), store.all('familyNotices', { userId })]);
      return { notifications: [...reminderRows.notifications, ...comments, ...stories, ...notices].sort((a,b) => b.dueAt-a.dueAt) };
    }
    if (data.action === 'readNotifications') {
      if (!Array.isArray(data.items) || data.items.length > 100) failure('VALIDATION_ERROR', '通知标识不正确');
      for (const item of data.items.filter(i => i && i.kind === 'story')) await feedback.readStoryNotice(userId,item);
      for (const item of data.items.filter(i => i && i.kind === 'comment')) await feedback.readComment(userId, item);
      for (const item of data.items.filter(i => i && i.kind === 'family')) {
        await store.transaction(async tx => {
          const row = await tx.get('familyNotices', item.id);
          if (row && row.userId === userId && row.dueAt === item.dueAt) await tx.set('familyNotices', row.id, { ...row, read: true });
        });
      }
      return reminders.readNotifications(userId, { items: data.items.filter(i => !i || !['family','comment','story'].includes(i.kind)) });
    }
    if (data.action === 'reminderSchedule') return reminders.schedule(userId, context, data);
    if (data.action === 'reminderCancel') return reminders.cancel(userId, data);
    if (data.action === 'reminderResolve') return reminders.resolve(userId, data);
    if (data.action === 'transcribe') {
      const asset = await authorizedAsset(userId, data.assetId), cacheId = id('asr', asset.id + ':' + asset.sha256 + ':' + ai.version);
      if (asset.kind === 'photo') failure('INVALID_AUDIO', '照片不能转写为原声');
      const { member } = await access(userId, asset.personId);
      if (member.permission !== 'owner' && !(member.permission === 'contribute' && asset.userId === userId)) failure('FORBIDDEN', '没有转写权限');
      return cachedAI(userId, asset.personId, cacheId, async () => ({ text: await ai.transcribe(await media.download(asset.fileID)) }));
    }
    if (data.action === 'health') return { available: true, aiConfigured: ai.configured, capabilities: { transcribe: ai.configured, extract: ai.configured }, extractVersion: ai.extractVersion || ai.version };
    if (data.action === 'history') { const { head } = await access(userId, data.personId); return { versions: (await store.list('history', { id: head.id }, 30)).filter(item => recoverable(head,item.revision)).map(x => ({ revision: x.revision, nodeCount: x.nodeCount, preservedAt: x.preservedAt })) }; }
    failure('NOT_FOUND', '接口不存在');
  }
  async function tick() {
    const due = await store.all('families', { 'handover.mode': 'succeed' });
    for (const f of due) if (f.handover.expiresAt <= Date.now()) await governance.settle(f.id);
    const pending = [...await store.all('merges', { status: 'approved' }), ...await store.all('merges', { status: 'migrating' }), ...await store.all('merges', { status: 'reverting' })];
    for (const j of pending.slice(0,5)) {
      try { await merges.advanceMerge(j.adminA, { id:j.id }); }
      catch (e) { await store.set('maintenance', 'merge_error_' + j.id, { mergeId: j.id, code: e.code || 'ERROR', at: Date.now() }); }
    }
    return reminders.sweep();
  }
  return { handle, stateFor, access, writeChunks, maintenance, sendReminders: tick };
}
module.exports = { createService, pack, hash, id };
