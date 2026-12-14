const { failure } = require('./shared/services/operations');
const { checkFamilyHallCredentialSafe } = require('./shared/services/sensitiveGuard');

const ALBUM_CATEGORIES = ['故居老宅', '历年全家福', '家族大事照', '岁月老物件', '纪念凭证'];

function createFamilyHall({ store, media, ai, governance, id, validId, audit }) {
  async function getFamilyHall(userId, data) {
    const { family, me } = await governance.familyFor(store, data.familyId, userId, false);
    const adminId = await governance.adminId(family);
    const isAdmin = adminId === userId || (!family.adminId && me.role === 'owner');
    const hall = (await store.get('familyHall', family.id)) || {
      id: family.id,
      familyId: family.id,
      motto: '',
      ancestralHome: '',
      migrationHistory: '',
      mottoDrafts: [],
      updatedAt: 0
    };
    const rawItems = (await store.all('familyHallItems', { familyId: family.id }))
      .filter(i => !i.deletedAt)
      .sort((a, b) => (b.year || 0) - (a.year || 0) || b.createdAt - a.createdAt);

    const items = await Promise.all(
      rawItems.map(async item => {
        let photoUrl = '';
        if (item.photoFileID && media && media.url) {
          try { photoUrl = await media.url(item.photoFileID); } catch (ignored) {}
        }
        return {
          id: item.id,
          category: item.category,
          title: item.title,
          description: item.description || '',
          year: item.year || null,
          location: item.location || '',
          photoAssetId: item.photoAssetId || '',
          photoUrl,
          sourcePersonId: item.sourcePersonId || '',
          sourceEventId: item.sourceEventId || '',
          uploaderName: item.uploaderName || '家人',
          createdAt: item.createdAt,
          canDelete: isAdmin || item.uploadedBy === userId
        };
      })
    );

    return {
      familyId: family.id,
      familyName: family.name,
      isAdmin,
      spirit: {
        motto: hall.motto || '',
        ancestralHome: hall.ancestralHome || '',
        migrationHistory: hall.migrationHistory || '',
        updatedAt: hall.updatedAt || 0,
        mottoDrafts: (hall.mottoDrafts || []).slice(0, 10)
      },
      categories: ALBUM_CATEGORIES,
      items
    };
  }

  // Only family admin can finalize 家风家训 / 祖籍 / 迁徙史; regular members may submit a draft suggestion.
  async function saveFamilySpirit(userId, data) {
    const motto = String(data.motto || '').trim();
    const ancestralHome = String(data.ancestralHome || '').trim();
    const migrationHistory = String(data.migrationHistory || '').trim();
    if (motto.length > 1000) failure('VALIDATION_ERROR', '家风家训最多 1000 字');
    if (ancestralHome.length > 100) failure('VALIDATION_ERROR', '祖籍最多 100 字');
    if (migrationHistory.length > 2000) failure('VALIDATION_ERROR', '迁徙史最多 2000 字');
    const suggestOnly = data.suggestOnly === true;

    return store.transaction(async tx => {
      const { family } = await governance.familyFor(tx, data.familyId, userId, !suggestOnly);
      const existing = (await tx.get('familyHall', family.id)) || {
        id: family.id,
        familyId: family.id,
        motto: '',
        ancestralHome: '',
        migrationHistory: '',
        mottoDrafts: []
      };
      const now = Date.now();
      if (suggestOnly) {
        if (!motto && !ancestralHome && !migrationHistory) failure('VALIDATION_ERROR', '请先填写建议内容');
        const user = await tx.get('users', userId);
        const drafts = [
          {
            id: id('draft', family.id + ':' + userId + ':' + now),
            authorId: userId,
            authorName: (user && user.nickname) || '家人',
            motto,
            ancestralHome,
            migrationHistory,
            createdAt: now
          },
          ...(existing.mottoDrafts || [])
        ].slice(0, 10);
        await tx.set('familyHall', family.id, { ...existing, mottoDrafts: drafts });
        if (audit) {
          await audit.record(tx, {
            familyId: family.id,
            scope: 'family',
            actorId: userId,
            action: 'family_motto_suggested',
            summary: '提交了家风家训共创建议'
          });
        }
        return { saved: true, suggested: true };
      }

      const next = {
        ...existing,
        motto,
        ancestralHome,
        migrationHistory,
        updatedBy: userId,
        updatedAt: now
      };
      await tx.set('familyHall', family.id, next);
      if (audit) {
        await audit.record(tx, {
          familyId: family.id,
          scope: 'family',
          actorId: userId,
          action: 'family_motto_finalized',
          summary: '定稿更新了家庭馆的家风家训与祖籍源流'
        });
      }
      return { saved: true, spirit: next };
    });
  }

  async function addFamilyHallItem(userId, data) {
    if (!validId(data.requestId)) failure('VALIDATION_ERROR', '请求标识不正确');
    const category = ALBUM_CATEGORIES.includes(data.category) ? data.category : '';
    if (!category) failure('VALIDATION_ERROR', '请选择有效的家庭馆相册分类');
    const title = String(data.title || '').trim();
    const description = String(data.description || '').trim();
    const location = String(data.location || '').trim().slice(0, 100);
    if (!title || title.length > 60) failure('VALIDATION_ERROR', '标题请填写 1–60 字');
    if (description.length > 500) failure('VALIDATION_ERROR', '说明最多 500 字');
    const safeCheck = checkFamilyHallCredentialSafe(title + ' ' + description);
    if (!safeCheck.ok) failure('VALIDATION_ERROR', safeCheck.reason);

    const yearRaw = data.year === '' || data.year === null || data.year === undefined ? null : Number(data.year);
    if (yearRaw !== null && (!Number.isInteger(yearRaw) || yearRaw < 1800 || yearRaw > new Date().getFullYear())) {
      failure('VALIDATION_ERROR', '年份格式不正确');
    }

    const { family } = await governance.familyFor(store, data.familyId, userId, false);
    let photoFileID = '';
    const photoAssetId = String(data.photoAssetId || '').trim();
    if (photoAssetId) {
      const asset = await store.get('assets', photoAssetId);
      if (!asset || asset.kind !== 'photo' || asset.familyId !== family.id || asset.status !== 'ready') {
        failure('INVALID_ASSET', '纪念照片尚未完成校验');
      }
      photoFileID = asset.fileID;
    }

    const key = id('hallitem', family.id + ':' + userId + ':' + data.requestId);
    const user = await store.get('users', userId);
    const item = await store.transaction(async tx => {
      await governance.familyFor(tx, family.id, userId, false);
      const existing = await tx.get('familyHallItems', key);
      if (existing) return existing;
      const row = {
        id: key,
        familyId: family.id,
        category,
        title,
        description,
        year: yearRaw,
        location,
        photoAssetId,
        photoFileID,
        sourcePersonId: String(data.sourcePersonId || ''),
        sourceEventId: String(data.sourceEventId || ''),
        uploadedBy: userId,
        uploaderName: (user && user.nickname) || '家人',
        createdAt: Date.now(),
        deletedAt: null
      };
      await tx.set('familyHallItems', key, row);
      if (audit) {
        await audit.record(tx, {
          familyId: family.id,
          scope: 'family',
          actorId: userId,
          action: 'family_hall_item_added',
          summary: '在家庭馆「' + category + '」新增了《' + title.slice(0, 20) + '》'
        });
      }
      return row;
    });
    return { item };
  }

  // Only family admin can delete other members' items; members can delete their own uploads.
  async function deleteFamilyHallItem(userId, data) {
    if (!validId(data.itemId)) failure('VALIDATION_ERROR', '条目标识不正确');
    await store.transaction(async tx => {
      const { family, me } = await governance.familyFor(tx, data.familyId, userId, false);
      const adminId = family.adminId || (me.role === 'owner' ? userId : '');
      const isAdmin = adminId === userId;
      const row = await tx.get('familyHallItems', data.itemId);
      if (!row || row.familyId !== family.id || row.deletedAt) failure('NOT_FOUND', '条目不存在');
      if (!isAdmin && row.uploadedBy !== userId) {
        failure('FORBIDDEN', '只有家庭管理员可以删除其他成员上传的内容');
      }
      await tx.set('familyHallItems', row.id, { ...row, deletedAt: Date.now() });
      if (audit) {
        await audit.record(tx, {
          familyId: family.id,
          scope: 'family',
          actorId: userId,
          action: 'family_hall_item_deleted',
          summary: '删除了家庭馆条目《' + row.title.slice(0, 20) + '》'
        });
      }
    });
    return { deleted: true };
  }

  // Lightweight sync from a major milestone or commemorative photo (NEVER private memos!)
  async function syncToFamilyHall(userId, data) {
    if (data.sourceType === 'privateMemo') {
      failure('FORBIDDEN', '重要事项线索备忘仅本人与指定管理人可见，禁止同步到家庭资料库');
    }
    return addFamilyHallItem(userId, {
      familyId: data.familyId,
      requestId: data.requestId,
      category: ALBUM_CATEGORIES.includes(data.category) ? data.category : '家族大事照',
      title: data.title,
      description: data.description,
      year: data.year,
      location: data.location,
      photoAssetId: data.photoAssetId || '',
      sourcePersonId: data.personId || '',
      sourceEventId: data.eventId || ''
    });
  }

  async function draftFamilyMotto(userId, data) {
    const { family } = await governance.familyFor(store, data.familyId, userId, false);
    const notes = String(data.notes || '').trim();
    if (!notes || notes.length > 10000) failure('VALIDATION_ERROR', '请先输入或选择一段家族对话材料');
    if (ai && ai.draftMotto) {
      const result = await ai.draftMotto({ familyName: family.name, notes });
      return result;
    }
    // Clean deterministic extraction fallback when AI is unconfigured
    const lines = notes.split(/[。！？\n]+/).map(s => s.trim()).filter(s => s.length >= 4).slice(0, 4);
    return {
      motto: lines.join('；') || notes.slice(0, 120),
      ancestralHome: '',
      migrationHistory: ''
    };
  }

  return {
    actions: {
      getFamilyHall,
      saveFamilySpirit,
      addFamilyHallItem,
      deleteFamilyHallItem,
      syncToFamilyHall,
      draftFamilyMotto
    },
    ALBUM_CATEGORIES
  };
}

module.exports = { createFamilyHall, ALBUM_CATEGORIES };
