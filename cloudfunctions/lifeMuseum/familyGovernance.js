const crypto = require('node:crypto');
const { failure } = require('./shared/services/operations');
const { permissionFor } = require('./permissions');
const DAY = 86400000;

function createGovernance({ store, id, media, audit }) {
  const memberKey = (familyId, userId) => id('membership', familyId + ':' + userId);
  async function member(tx, familyId, userId) {
    const row = await tx.get('memberships', memberKey(familyId, userId));
    if (!row) failure('FORBIDDEN', '请先加入家庭');
    return row;
  }
  async function familyFor(tx, familyId, userId, adminOnly = false) {
    const me = await member(tx, familyId, userId);
    const family = await tx.get('families', familyId);
    if (!family || family.mergedInto) failure('NOT_FOUND', '家庭已变更，请重新打开家人页');
    if (adminOnly && (family.adminId ? family.adminId !== userId : me.role !== 'owner'))
      failure('FORBIDDEN', '请由家庭管理员操作');
    if (family.mergeLock) failure('CONFLICT', '家庭正在合并，请稍后重试');
    return { family, me };
  }
  async function familyByCode(tx, code) {
    if (!/^\d{6}$/.test(code || '')) failure('VALIDATION_ERROR', '请输入六位家庭码');
    const index = await tx.get('joinCodes', code);
    if (!index || index.expiresAt <= Date.now()) failure('NOT_FOUND', '家庭码已关闭或过期');
    const family = await tx.get('families', index.familyId);
    if (!family || family.joinCode !== code || family.joinCodeExpiresAt <= Date.now())
      failure('NOT_FOUND', '家庭码已关闭或过期');
    const target = family.mergedInto ? await tx.get('families', family.mergedInto) : family;
    if (!target || target.mergeLock) failure('CONFLICT', '家庭正在合并，请稍后重试');
    return target;
  }
  async function changeCode(userId, data) {
    return store.transaction(async (tx) => {
      const { family } = await familyFor(tx, data.familyId, userId, true);
      let code = null,
        expiresAt = null;
      if (!data.close) {
        do {
          code = String(crypto.randomInt(1000000)).padStart(6, '0');
        } while (await tx.get('joinCodes', code));
        expiresAt = Date.now() + 7 * DAY;
        await tx.set('joinCodes', code, { familyId: family.id, expiresAt });
      }
      if (family.joinCode) await tx.remove('joinCodes', family.joinCode);
      await tx.set('families', family.id, { ...family, joinCode: code, joinCodeExpiresAt: expiresAt });
      return { code, expiresAt };
    });
  }
  async function familyQR(userId, data) {
    const { family } = await familyFor(store, data.familyId, userId, true);
    if (!family.joinCode || family.joinCodeExpiresAt <= Date.now())
      failure('NOT_FOUND', '请先生成新的家庭码');
    return { image: await media.familyQR(family.joinCode, data.envVersion) };
  }
  async function requestJoin(userId, data) {
    return store.transaction(async (tx) => {
      const family = await familyByCode(tx, String(data.code || ''));
      const name = String(data.name || '').trim(),
        relation = String(data.relation || '').trim();
      if (!name || name.length > 30 || !relation || relation.length > 80)
        failure('VALIDATION_ERROR', '请填写姓名和与家人的关系');
      if (await tx.get('memberships', memberKey(family.id, userId)))
        failure('VALIDATION_ERROR', '你已经是这家的成员');
      const key = id('join', family.id + ':' + userId);
      const old = await tx.get('joinRequests', key);
      if (!old || old.status !== 'pending')
        await tx.set('joinRequests', key, {
          id: key,
          familyId: family.id,
          type: 'code',
          userId,
          name,
          relation,
          status: 'pending',
          createdAt: Date.now()
        });
      return { status: 'pending' };
    });
  }
  async function myJoinStatus(userId) {
    const rows = await store.all('joinRequests', { userId, type: 'code' });
    return {
      requests: rows
        .sort((a, b) => b.createdAt - a.createdAt)
        .map(({ id, status, familyId, personId }) => ({ id, status, familyId, personId: personId || '' }))
    };
  }
  async function reviewApplication(userId, data) {
    return store.transaction(async (tx) => {
      const { family } = await familyFor(tx, data.familyId, userId, true);
      const r = await tx.get('joinRequests', data.id);
      if (!r || r.type !== 'code' || r.familyId !== family.id) failure('NOT_FOUND', '申请不存在');
      if (r.status !== 'pending') return { status: r.status };
      if (!data.approve) {
        await tx.set('joinRequests', r.id, { ...r, status: 'rejected' });
        return { status: 'rejected' };
      }
      const user = await tx.get('users', r.userId);
      if (
        !user ||
        user.familyIds.length >= 100 ||
        (await tx.get('memberships', memberKey(family.id, r.userId)))
      )
        failure('CONFLICT', '成员状态已变更，请刷新');
      let personId = data.personId;
      let grants = {};
      if (personId) {
        const head = await tx.get('people', personId);
        if (!head || head.familyId !== family.id || !family.personIds.includes(personId) || head.claimedBy)
          failure('CONFLICT', '该人物不能认领');
        if (head.person && head.person.deceased)
          failure('VALIDATION_ERROR', '已故亲人档案不可被认领');
        const previous = head.ownerId && (await tx.get('memberships', memberKey(family.id, head.ownerId)));
        if (previous && previous.personId === personId) failure('CONFLICT', '人物已被认领');
        await tx.set('people', personId, { ...head, claimedBy: r.userId });
        if (permissionFor(await member(tx, family.id, userId), head, userId) === 'owner')
          grants[personId] = 'contribute';
      } else {
        if (
          !family.personIds.includes(data.target) ||
          !['父亲', '母亲', '儿子', '女儿', '配偶', '兄弟姐妹'].includes(data.label)
        )
          failure('VALIDATION_ERROR', '请选择一位家人并指定关系');
        if (family.personIds.length >= 1000) failure('PERSON_LIMIT', '家庭人数已达上限');
        personId = id('person', r.id);
        const person = {
          id: personId,
          name: r.name,
          gender: '',
          birthDate: '',
          birthYear: '',
          deceased: false,
          bio: ''
        };
        await tx.set('people', personId, {
          id: personId,
          familyId: family.id,
          ownerId: r.userId,
          claimedBy: r.userId,
          person,
          revision: 0,
          chunks: [],
          nodeCount: 0,
          updatedAt: Date.now()
        });
        require('./familyTree').connectRelative(family, personId, data.target, data.label);
        family.personIds.push(personId);
        await tx.set('families', family.id, family);
      }
      await tx.set('memberships', memberKey(family.id, r.userId), {
        familyId: family.id,
        userId: r.userId,
        role: 'member',
        personId,
        grants,
        joinedAt: Date.now()
      });
      await tx.set('users', r.userId, {
        ...user,
        nickname: user.nickname || r.name,
        familyIds: [...new Set([...user.familyIds, family.id])]
      });
      await tx.set('joinRequests', r.id, { ...r, status: 'approved', personId });
      if (audit) {
        await audit.record(tx, {
          familyId: family.id,
          scope: 'family',
          actorId: userId,
          action: 'member_approved',
          summary: '同意了 ' + r.name + ' 加入家庭'
        });
      }
      return { status: 'approved' };
    });
  }
  async function adminId(family) {
    if (family.adminId) return family.adminId;
    const owners = await store.all('memberships', { familyId: family.id, role: 'owner' });
    if (owners.length !== 1) failure('CONFLICT', '家庭管理员资料不完整');
    return owners[0].userId;
  }
  async function switchAdmin(tx, family, from, to) {
    const old = await member(tx, family.id, from),
      next = await member(tx, family.id, to);
    await tx.set('memberships', memberKey(family.id, from), {
      ...old,
      role: 'member',
      ownsLegacyArchives: old.ownsLegacyArchives !== false
    });
    await tx.set('memberships', memberKey(family.id, to), {
      ...next,
      role: 'owner',
      ownsLegacyArchives: !!next.ownsLegacyArchives
    });
    await tx.set('families', family.id, { ...family, adminId: to, handover: null });
    if (audit) {
      await audit.record(tx, {
        familyId: family.id,
        scope: 'family',
        actorId: to,
        action: 'family_admin_switched',
        summary: '完成了家庭管理员交接'
      });
    }
  }
  async function ownsArchive(tx, me, personId) {
    const head = personId && (await tx.get('people', personId));
    return head && head.familyId === me.familyId && permissionFor(me, head, me.userId) === 'owner';
  }
  async function manageAdmin(userId, data) {
    await member(store, data.familyId, userId);
    await settle(data.familyId);
    const base = await store.get('families', data.familyId);
    if (!base) failure('NOT_FOUND', '家庭不存在');
    const fallback = await adminId(base);
    return store.transaction(async (tx) => {
      const { family, me } = await familyFor(tx, data.familyId, userId);
      const current = family.adminId || fallback,
        handover = family.handover;
      if (data.mode === 'offer' || data.mode === 'succeed') {
        if (family.mergeId) {
          const job = await tx.get('merges', family.mergeId);
          if (job && !['done', 'reverted', 'declined'].includes(job.status))
            failure('CONFLICT', '请先完成家庭合并');
        }
        if (handover) failure('CONFLICT', '已有一项待处理的交接');
        let to = data.userId,
          expiresAt = null;
        if (data.mode === 'offer') {
          if (current !== userId || userId === to) failure('FORBIDDEN', '请选择其他成员接任');
          await member(tx, family.id, to);
        } else {
          to = userId;
          const admin = await tx.get('users', current);
          if (
            current === to ||
            !admin ||
            !admin.lastLoginAt ||
            admin.lastLoginAt > Date.now() - 60 * DAY ||
            !(await ownsArchive(tx, me, data.personId))
          )
            failure('FORBIDDEN', '接任需要管理一份家人档案，且现任管理员已六十天未登录');
          expiresAt = Date.now() + 7 * DAY;
        }
        const recipient = data.mode === 'offer' ? to : current;
        const noticeId = id('notice', family.id + ':' + Date.now() + ':' + recipient);
        await tx.set('familyNotices', noticeId, {
          id: noticeId,
          userId: recipient,
          familyId: family.id,
          kind: 'family',
          title: data.mode === 'offer' ? '请确认接任家庭管理员' : '家人申请接任管理员',
          dueAt: Date.now(),
          read: false
        });
        await tx.set('families', family.id, {
          ...family,
          adminId: current,
          handover: { mode: data.mode, from: current, to, personId: data.personId || '', expiresAt }
        });
      } else if (data.mode === 'cancel') {
        if (!handover || (handover.mode !== 'succeed' && ![current, handover.to].includes(userId)))
          failure('FORBIDDEN', '没有待处理的交接');
        await tx.set('families', family.id, { ...family, handover: null });
      } else if (data.mode === 'accept') {
        if (!handover || handover.to !== userId || handover.mode !== 'offer')
          failure('FORBIDDEN', '没有待接受的交接');
        await switchAdmin(tx, family, current, userId);
      } else failure('VALIDATION_ERROR', '未知的交接操作');
      return { saved: true };
    });
  }
  async function settle(familyId) {
    return store.transaction(async (tx) => {
      const family = await tx.get('families', familyId),
        h = family && family.handover;
      if (family && !family.mergeLock && h && h.mode === 'succeed' && h.expiresAt <= Date.now()) {
        const next = await member(tx, familyId, h.to);
        if (await ownsArchive(tx, next, h.personId)) await switchAdmin(tx, family, h.from, h.to);
        else await tx.set('families', family.id, { ...family, handover: null });
      }
    });
  }
  async function familyManagement(userId, data) {
    await member(store, data.familyId, userId);
    await settle(data.familyId);
    const family = await store.get('families', data.familyId),
      current = await adminId(family);
    const members = await store.all('memberships', { familyId: family.id });
    const users = await Promise.all(
      members.map(async (m) => ({
        id: m.userId,
        name: (await store.get('users', m.userId)).nickname || '家人'
      }))
    );
    const admin = userId === current;
    const requests = admin
      ? await store.all('joinRequests', { familyId: family.id, type: 'code', status: 'pending' })
      : [];
    return {
      adminId: current,
      admin,
      users,
      handover: family.handover || null,
      code: admin && family.joinCodeExpiresAt > Date.now() ? family.joinCode : '',
      expiresAt: family.joinCodeExpiresAt || 0,
      requests: requests.map(({ id, name, relation }) => ({ id, name, relation })),
      mergeId: family.mergeId || ''
    };
  }
  return {
    actions: {
      familyManagement,
      changeCode,
      familyQR,
      requestJoin,
      myJoinStatus,
      reviewApplication,
      manageAdmin
    },
    familyFor,
    familyByCode,
    member,
    memberKey,
    adminId,
    settle
  };
}
module.exports = { createGovernance, DAY };
