const { failure } = require('./shared/services/operations');
const { checkPrivateMemoSafe } = require('./shared/services/sensitiveGuard');
const { permissionFor } = require('./permissions');

const CATEGORIES = ['文稿存放', '保单线索', '纪念账号', '其他线索'];

function createPrivateMemo({ store, id, audit }) {
  const memberKey = (familyId, userId) => id('membership', familyId + ':' + userId);

  async function resolveAuthority(tx, userId, personId) {
    const head = personId && (await tx.get('people', personId));
    if (!head || head.mergedPersonId) failure('NOT_FOUND', '人物档案不存在');
    const family = await tx.get('families', head.familyId);
    if (!family || family.mergedInto || family.mergeLock) failure('CONFLICT', '家庭变更中，请稍后重试');
    const member = await tx.get('memberships', memberKey(head.familyId, userId));
    if (!member) failure('FORBIDDEN', '没有访问权限');
    const memo = await tx.get('privateMemos', head.id);
    const isSelf = head.claimedBy ? head.claimedBy === userId : member.personId === head.id;
    const isArchiveOwner = permissionFor(member, head, userId) === 'owner';
    const designatedManagerId = (memo && memo.designatedManagerId) || (!head.claimedBy ? head.ownerId || '' : '');
    const isDesignated = !!designatedManagerId && designatedManagerId === userId;
    const canRead = isSelf || isDesignated || (!head.claimedBy && isArchiveOwner);
    const canEdit = isSelf || (!head.claimedBy && isArchiveOwner);
    if (!canRead) failure('FORBIDDEN', '重要事项线索备忘仅本人与指定唯一管理人可见');
    return { head, family, member, memo, isSelf, isDesignated, canEdit, designatedManagerId };
  }

  async function getPrivateMemo(userId, data) {
    const { head, memo, isSelf, isDesignated, canEdit, designatedManagerId } = await resolveAuthority(
      store,
      userId,
      data.personId
    );
    const members = await store.all('memberships', { familyId: head.familyId });
    const candidates = await Promise.all(
      members
        .filter(m => m.userId !== head.claimedBy && m.userId !== userId)
        .map(async m => {
          const u = await store.get('users', m.userId);
          return { userId: m.userId, name: (u && u.nickname) || '家庭成员' };
        })
    );
    return {
      personId: head.id,
      canEdit,
      isSelf,
      isDesignated,
      designatedManagerId,
      items: (memo && memo.items) || [],
      updatedAt: (memo && memo.updatedAt) || 0,
      candidates
    };
  }

  async function savePrivateMemo(userId, data) {
    if (!Array.isArray(data.items) || data.items.length > 30) {
      failure('VALIDATION_ERROR', '最多保留 30 条重要事项线索');
    }
    const cleanItems = data.items.map((item, idx) => {
      if (!item || typeof item !== 'object') failure('VALIDATION_ERROR', '线索格式不正确');
      const category = CATEGORIES.includes(item.category) ? item.category : '其他线索';
      const title = String(item.title || '').trim();
      const clue = String(item.clue || '').trim();
      if (!title || title.length > 40) failure('VALIDATION_ERROR', '线索标题请填写 1–40 字');
      if (!clue || clue.length > 300) failure('VALIDATION_ERROR', '线索位置说明请填写 1–300 字');
      const safeTitle = checkPrivateMemoSafe(title);
      if (!safeTitle.ok) failure('VALIDATION_ERROR', safeTitle.reason);
      const safeClue = checkPrivateMemoSafe(clue);
      if (!safeClue.ok) failure('VALIDATION_ERROR', safeClue.reason);
      return {
        id: typeof item.id === 'string' && /^[a-zA-Z0-9_-]{4,80}$/.test(item.id) ? item.id : 'clue_' + Date.now().toString(36) + '_' + idx,
        category,
        title,
        clue
      };
    });

    return store.transaction(async tx => {
      const { head, canEdit } = await resolveAuthority(tx, userId, data.personId);
      if (!canEdit) failure('FORBIDDEN', '只有本人（或未认领档案管理人）可以修改线索备忘');
      let designatedManagerId = String(data.designatedManagerId || '').trim();
      if (designatedManagerId) {
        if (designatedManagerId === userId) designatedManagerId = '';
        else {
          const targetMember = await tx.get('memberships', memberKey(head.familyId, designatedManagerId));
          if (!targetMember) failure('VALIDATION_ERROR', '指定管理人必须是当前家庭成员');
        }
      }
      const next = {
        id: head.id,
        personId: head.id,
        familyId: head.familyId,
        designatedManagerId,
        items: cleanItems,
        neverSyncToFamily: true,
        updatedBy: userId,
        updatedAt: Date.now()
      };
      await tx.set('privateMemos', head.id, next);
      if (audit) {
        await audit.record(tx, {
          familyId: head.familyId,
          personId: head.id,
          scope: 'archive',
          actorId: userId,
          action: 'private_memo_updated',
          summary: '更新了重要事项线索备忘（仅本人与指定管理人可见）'
        });
      }
      return { saved: true, updatedAt: next.updatedAt, items: cleanItems, designatedManagerId };
    });
  }

  return { actions: { getPrivateMemo, savePrivateMemo } };
}

module.exports = { createPrivateMemo, CATEGORIES };
