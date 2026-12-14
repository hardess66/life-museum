const { failure } = require('./shared/services/operations');

const VOICE_CATEGORIES = ['乡音寄语', '婴儿奶音', '家庭祝福', '日常声音'];

function createVoiceBox({ store, media, access, id, validId, audit }) {
  async function listVoiceCapsules(userId, data) {
    const { head, member } = await access(userId, data.personId);
    const rows = (await store.all('voiceCapsules', { personId: head.id }))
      .filter(r => !r.deletedAt)
      .sort((a, b) => b.createdAt - a.createdAt);
    return {
      capsules: rows.map(r => ({
        id: r.id,
        personId: r.personId,
        title: r.title,
        category: r.category,
        note: r.note || '',
        duration: r.duration || 0,
        recorderName: r.recorderName || '家人',
        createdAt: r.createdAt,
        canDelete: r.recordedBy === userId || member.permission === 'owner'
      }))
    };
  }

  async function saveVoiceCapsule(userId, data) {
    const { head, member } = await access(userId, data.personId);
    if (member.role === 'viewer') failure('FORBIDDEN', '需要贡献或管理权限才能录入留声匣');
    if (!validId(data.requestId) || !validId(data.assetId)) failure('VALIDATION_ERROR', '录音参数不正确');
    const title = String(data.title || '').trim();
    if (!title || title.length > 40) failure('VALIDATION_ERROR', '标题请填写 1–40 字');
    const category = VOICE_CATEGORIES.includes(data.category) ? data.category : '日常声音';
    const note = String(data.note || '').trim().slice(0, 200);
    const duration = Number(data.duration) || 0;
    if (duration < 500 || duration > 180000) failure('EMPTY_AUDIO', '声音请控制在 0.5 秒至 3 分钟');
    const asset = await store.get('assets', data.assetId);
    if (!asset || asset.kind !== 'audio' || asset.personId !== head.id || asset.userId !== userId || asset.status !== 'ready') {
      failure('INVALID_ASSET', '声音文件尚未完成云端校验');
    }
    const key = id('capsule', head.id + ':' + userId + ':' + data.requestId);
    const user = await store.get('users', userId);
    const capsule = await store.transaction(async tx => {
      const existing = await tx.get('voiceCapsules', key);
      if (existing) return existing;
      const row = {
        id: key,
        familyId: head.familyId,
        personId: head.id,
        title,
        category,
        note,
        audioAssetId: asset.id,
        audioFileID: asset.fileID,
        duration,
        recordedBy: userId,
        recorderName: (user && user.nickname) || '家人',
        createdAt: Date.now(),
        deletedAt: null
      };
      await tx.set('voiceCapsules', key, row);
      if (audit) {
        await audit.record(tx, {
          familyId: head.familyId,
          personId: head.id,
          scope: 'archive',
          actorId: userId,
          action: 'voice_capsule_saved',
          summary: '留声匣新增「' + title + '」'
        });
      }
      return row;
    });
    return { capsule };
  }

  async function voiceCapsuleAudio(userId, data) {
    const { head } = await access(userId, data.personId);
    const row = data.capsuleId && (await store.get('voiceCapsules', data.capsuleId));
    if (!row || row.personId !== head.id || row.deletedAt || !row.audioFileID) {
      failure('NOT_FOUND', '这段留声不存在或已删除');
    }
    return { url: await media.url(row.audioFileID), duration: row.duration || 0 };
  }

  async function deleteVoiceCapsule(userId, data) {
    const { head, member } = await access(userId, data.personId);
    let audioFileID = '';
    await store.transaction(async tx => {
      const row = data.capsuleId && (await tx.get('voiceCapsules', data.capsuleId));
      if (!row || row.personId !== head.id || row.deletedAt) failure('NOT_FOUND', '这段留声不存在');
      if (row.recordedBy !== userId && member.permission !== 'owner') {
        failure('FORBIDDEN', '只有录制人或档案管理人可以删除');
      }
      audioFileID = row.audioFileID || '';
      await tx.set('voiceCapsules', row.id, { ...row, deletedAt: Date.now(), audioFileID: '' });
      if (audit) {
        await audit.record(tx, {
          familyId: head.familyId,
          personId: head.id,
          scope: 'archive',
          actorId: userId,
          action: 'voice_capsule_deleted',
          summary: '删除了留声「' + row.title + '」'
        });
      }
    });
    if (audioFileID && media && media.remove) {
      try { await media.remove(audioFileID); } catch (ignored) {}
    }
    return { deleted: true };
  }

  // Portrait focus alignment & optional standalone photos for "真实照片岁月轴"
  async function getPortraitMeta(userId, data) {
    const { head } = await access(userId, data.personId);
    const row = await store.get('portraitMeta', head.id);
    return { meta: (row && row.entries) || {} };
  }

  async function savePortraitMeta(userId, data) {
    const { head, member } = await access(userId, data.personId);
    if (member.role === 'viewer') failure('FORBIDDEN', '没有修改照片对齐设置的权限');
    if (!validId(data.assetId)) failure('VALIDATION_ERROR', '照片标识不正确');
    const asset = await store.get('assets', data.assetId);
    if (!asset || asset.kind !== 'photo' || asset.personId !== head.id || asset.status !== 'ready') {
      failure('INVALID_ASSET', '照片不存在或尚未校验');
    }
    const clamp = (v, min, max, fallback) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    };
    const yearRaw = data.year === '' || data.year === null || data.year === undefined ? null : Number(data.year);
    if (yearRaw !== null && (!Number.isInteger(yearRaw) || yearRaw < 1850 || yearRaw > new Date().getFullYear())) {
      failure('VALIDATION_ERROR', '拍摄年份不正确');
    }
    const entry = {
      eyeX: clamp(data.eyeX, 0.2, 0.8, 0.5),
      eyeY: clamp(data.eyeY, 0.15, 0.7, 0.36),
      scale: clamp(data.scale, 1, 2.4, 1),
      year: yearRaw,
      caption: String(data.caption || '').trim().slice(0, 60),
      standalone: !!data.standalone,
      updatedAt: Date.now()
    };
    return store.transaction(async tx => {
      const existing = (await tx.get('portraitMeta', head.id)) || { id: head.id, personId: head.id, familyId: head.familyId, entries: {} };
      const entries = { ...(existing.entries || {}), [asset.id]: entry };
      if (Object.keys(entries).length > 120) failure('VALIDATION_ERROR', '岁月轴照片数量已达上限');
      await tx.set('portraitMeta', head.id, { ...existing, entries, updatedAt: Date.now() });
      return { saved: true, meta: entries };
    });
  }

  return {
    actions: {
      listVoiceCapsules,
      saveVoiceCapsule,
      voiceCapsuleAudio,
      deleteVoiceCapsule,
      getPortraitMeta,
      savePortraitMeta
    },
    VOICE_CATEGORIES
  };
}

module.exports = { createVoiceBox, VOICE_CATEGORIES };
