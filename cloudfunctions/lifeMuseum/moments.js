const { failure } = require('./shared/services/operations');

const MOOD_TAGS = ['暖心', '幽默', '坚韧', '手艺', '关爱', '难忘'];

function createMoments({ store, media, access, id, validId, audit }) {
  async function listMoments(userId, data) {
    const { head, member } = await access(userId, data.personId);
    const rows = (await store.all('moments', { personId: head.id }))
      .filter(r => !r.deletedAt)
      .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.createdAt - a.createdAt);

    const items = await Promise.all(
      rows.map(async r => {
        let photoUrl = '';
        if (r.photoAssetId && media && media.url) {
          const asset = await store.get('assets', r.photoAssetId);
          if (asset && asset.status === 'ready' && asset.personId === head.id) {
            try { photoUrl = await media.url(asset.fileID); } catch (ignored) {}
          }
        }
        return {
          id: r.id,
          personId: r.personId,
          content: r.content,
          authorName: r.authorName,
          authorRole: r.authorRole || '',
          moodTag: r.moodTag || '',
          photoAssetId: r.photoAssetId || '',
          photoUrl,
          createdAt: r.createdAt,
          canDelete: r.authorId === userId || member.permission === 'owner'
        };
      })
    );
    return { moments: items };
  }

  async function createMoment(userId, data) {
    const { head } = await access(userId, data.personId);
    if (!validId(data.requestId)) failure('VALIDATION_ERROR', '请求标识不正确');
    const content = String(data.content || '').trim();
    if (!content || content.length > 500) failure('VALIDATION_ERROR', '温暖瞬间请填写 1–500 字');
    const authorRole = String(data.authorRole || '').trim().slice(0, 20);
    const moodTag = String(data.moodTag || '').trim().slice(0, 12);
    const photoAssetId = String(data.photoAssetId || '').trim();
    if (photoAssetId) {
      const asset = await store.get('assets', photoAssetId);
      if (!asset || asset.kind !== 'photo' || asset.personId !== head.id || asset.status !== 'ready') {
        failure('INVALID_ASSET', '照片尚未完成校验');
      }
    }
    const key = id('moment', head.id + ':' + userId + ':' + data.requestId);
    const user = await store.get('users', userId);
    const authorName = (user && user.nickname) || '家人';
    const record = await store.transaction(async tx => {
      const old = await tx.get('moments', key);
      if (old) return old;
      const item = {
        id: key,
        familyId: head.familyId,
        personId: head.id,
        content,
        authorId: userId,
        authorName,
        authorRole,
        moodTag,
        photoAssetId,
        createdAt: Date.now(),
        deletedAt: null
      };
      await tx.set('moments', key, item);
      if (audit) {
        await audit.record(tx, {
          familyId: head.familyId,
          personId: head.id,
          scope: 'archive',
          actorId: userId,
          action: 'moment_created',
          summary: (authorRole || authorName) + '记录了一条温暖瞬间'
        });
      }
      return item;
    });
    return { moment: record };
  }

  async function deleteMoment(userId, data) {
    const { head, member } = await access(userId, data.personId);
    if (!validId(data.momentId)) failure('VALIDATION_ERROR', '印象标识不正确');
    await store.transaction(async tx => {
      const row = await tx.get('moments', data.momentId);
      if (!row || row.personId !== head.id || row.deletedAt) failure('NOT_FOUND', '这条温暖瞬间不存在');
      if (row.authorId !== userId && member.permission !== 'owner') {
        failure('FORBIDDEN', '只有记录人或档案管理人可以删除');
      }
      await tx.set('moments', row.id, { ...row, deletedAt: Date.now() });
      if (audit) {
        await audit.record(tx, {
          familyId: head.familyId,
          personId: head.id,
          scope: 'archive',
          actorId: userId,
          action: 'moment_deleted',
          summary: '删除了一条温暖瞬间'
        });
      }
    });
    return { deleted: true };
  }

  return { actions: { listMoments, createMoment, deleteMoment }, MOOD_TAGS };
}

module.exports = { createMoments, MOOD_TAGS };
