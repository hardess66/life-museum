const crypto = require('node:crypto');
const { failure } = require('./shared/services/operations');
const { treeCatalog } = require('./familyTree');

function createPartnerLinks({ store, governance, id, validId, audit }) {
  const { familyFor, familyByCode, adminId } = governance;

  async function listPartnerLinks(userId, data) {
    const { family, me } = await familyFor(store, data.familyId, userId, false);
    const currentAdmin = await adminId(family);
    const isAdmin = currentAdmin === userId || (!family.adminId && me.role === 'owner');
    const [asA, asB] = await Promise.all([
      store.all('partnerLinks', { familyA: family.id }),
      store.all('partnerLinks', { familyB: family.id })
    ]);
    const rows = [...asA, ...asB]
      .filter(l => !['declined', 'unlinked'].includes(l.status))
      .sort((a, b) => b.createdAt - a.createdAt);
    const links = await Promise.all(
      rows.map(async l => {
        const otherId = l.familyA === family.id ? l.familyB : l.familyA;
        const otherFamily = await store.get('families', otherId);
        const personA = l.personAId ? await store.get('people', l.personAId) : null;
        const personB = l.personBId ? await store.get('people', l.personBId) : null;
        let peopleA = [];
        let peopleB = [];
        if (l.status === 'active') {
          const [headsA, headsB] = await Promise.all([
            store.all('people', { familyId: l.familyA }),
            store.all('people', { familyId: l.familyB })
          ]);
          peopleA = headsA
            .filter(h => !h.mergedPersonId && h.id !== l.personAId)
            .map(h => ({ id: h.id, name: (h.person && h.person.name) || '' }));
          peopleB = headsB
            .filter(h => !h.mergedPersonId && h.id !== l.personBId)
            .map(h => ({ id: h.id, name: (h.person && h.person.name) || '' }));
        }
        return {
          id: l.id,
          status: l.status,
          side: l.familyA === family.id ? 'a' : 'b',
          familyA: l.familyA,
          familyB: l.familyB,
          otherFamilyId: otherId,
          otherFamilyName: (otherFamily && otherFamily.name) || '伴侣家庭',
          personAId: l.personAId,
          personAName: (personA && personA.person && personA.person.name) || '',
          personBId: l.personBId || '',
          personBName: (personB && personB.person && personB.person.name) || l.partnerPersonHint || '',
          sharedChildPairs: l.sharedChildPairs || [],
          peopleA,
          peopleB,
          canRespond: l.status === 'pending' && l.familyB === family.id && isAdmin,
          canManage: isAdmin,
          createdAt: l.createdAt
        };
      })
    );
    return { links, isAdmin };
  }

  async function requestPartnerLink(userId, data) {
    const { family: famA } = await familyFor(store, data.familyId, userId, true);
    if (!validId(data.personId) || !famA.personIds.includes(data.personId)) {
      failure('VALIDATION_ERROR', '请选择本家庭中需要联结伴侣关系网的本人或家人');
    }
    const famB = await familyByCode(store, String(data.code || ''));
    if (famB.id === famA.id) failure('VALIDATION_ERROR', '请选择另一方家庭的六位家庭码');
    const adminB = await adminId(famB);
    const partnerPersonHint = String(data.partnerPersonName || '').trim().slice(0, 30);
    const key = id('plink', [famA.id, famB.id].sort().join(':') + ':' + crypto.randomBytes(6).toString('hex'));

    return store.transaction(async tx => {
      const existingA = await store.all('partnerLinks', { familyA: famA.id, familyB: famB.id });
      const existingB = await store.all('partnerLinks', { familyA: famB.id, familyB: famA.id });
      if ([...existingA, ...existingB].some(l => ['pending', 'active'].includes(l.status))) {
        failure('CONFLICT', '两个家庭之间已有伴侣关系网联结或待确认申请');
      }
      const now = Date.now();
      const link = {
        id: key,
        familyA: famA.id,
        familyB: famB.id,
        adminA: userId,
        adminB,
        personAId: data.personId,
        personBId: '',
        partnerPersonHint,
        sharedChildPairs: [],
        status: 'pending',
        createdAt: now,
        updatedAt: now
      };
      await tx.set('partnerLinks', key, link);
      const noticeKey = id('notice', 'plink:' + key + ':' + adminB);
      await tx.set('familyNotices', noticeKey, {
        id: noticeKey,
        kind: 'family',
        familyId: famB.id,
        userId: adminB,
        title: famA.name + '申请联结伴侣关系网',
        dueAt: now,
        read: false
      });
      if (audit) {
        await audit.record(tx, {
          familyId: famA.id,
          scope: 'family',
          actorId: userId,
          action: 'partner_link_requested',
          summary: '向「' + famB.name + '」发起了联结伴侣关系网申请'
        });
      }
      return { link };
    });
  }

  async function respondPartnerLink(userId, data) {
    if (!validId(data.linkId)) failure('VALIDATION_ERROR', '联结标识不正确');
    return store.transaction(async tx => {
      const link = await tx.get('partnerLinks', data.linkId);
      if (!link || link.status !== 'pending') failure('NOT_FOUND', '联结申请不存在或已处理');
      const { family: famB } = await familyFor(tx, link.familyB, userId, true);
      const now = Date.now();
      if (data.approve !== true) {
        await tx.set('partnerLinks', link.id, { ...link, status: 'declined', updatedAt: now });
        return { status: 'declined' };
      }
      if (!validId(data.personBId) || !famB.personIds.includes(data.personBId)) {
        failure('VALIDATION_ERROR', '请选择本家庭中对应的配偶人物');
      }
      const famA = await tx.get('families', link.familyA);
      if (!famA || famA.mergedInto || famA.mergeLock) failure('CONFLICT', '对方家庭正在变更，请稍后重试');
      const pairs = validateChildPairs(data.sharedChildPairs || [], famA, famB);
      const updated = {
        ...link,
        personBId: data.personBId,
        sharedChildPairs: pairs,
        status: 'active',
        confirmedAt: now,
        updatedAt: now
      };
      await tx.set('partnerLinks', link.id, updated);
      const noticeKey = id('notice', 'plink_ok:' + link.id + ':' + link.adminA);
      await tx.set('familyNotices', noticeKey, {
        id: noticeKey,
        kind: 'family',
        familyId: famA.id,
        userId: link.adminA,
        title: famB.name + '已同意联结伴侣关系网',
        dueAt: now,
        read: false
      });
      if (audit) {
        await audit.record(tx, {
          familyId: famB.id,
          scope: 'family',
          actorId: userId,
          action: 'partner_link_confirmed',
          summary: '确认与「' + famA.name + '」联结伴侣关系网（双方家庭空间各自独立管理）'
        });
        await audit.record(tx, {
          familyId: famA.id,
          scope: 'family',
          actorId: userId,
          action: 'partner_link_confirmed',
          summary: '与「' + famB.name + '」完成伴侣关系网联结'
        });
      }
      return { status: 'active', link: updated };
    });
  }

  function validateChildPairs(pairs, famA, famB) {
    if (!Array.isArray(pairs) || pairs.length > 20) failure('VALIDATION_ERROR', '共同子女核对数量超出限制');
    const seenA = new Set();
    const seenB = new Set();
    return pairs.map(pair => {
      if (!pair || !famA.personIds.includes(pair.childAId) || !famB.personIds.includes(pair.childBId)) {
        failure('VALIDATION_ERROR', '共同子女配对必须分别来自双方家庭');
      }
      if (seenA.has(pair.childAId) || seenB.has(pair.childBId)) {
        failure('VALIDATION_ERROR', '每个共同子女只能核对配对一次');
      }
      seenA.add(pair.childAId);
      seenB.add(pair.childBId);
      return { childAId: pair.childAId, childBId: pair.childBId };
    });
  }

  async function updatePartnerSharedChildren(userId, data) {
    if (!validId(data.linkId)) failure('VALIDATION_ERROR', '联结标识不正确');
    return store.transaction(async tx => {
      const link = await tx.get('partnerLinks', data.linkId);
      if (!link || link.status !== 'active') failure('NOT_FOUND', '伴侣关系网联结未生效');
      const side = data.familyId === link.familyB ? link.familyB : link.familyA;
      await familyFor(tx, side, userId, true);
      const [famA, famB] = await Promise.all([tx.get('families', link.familyA), tx.get('families', link.familyB)]);
      const pairs = validateChildPairs(data.sharedChildPairs || [], famA, famB);
      const next = { ...link, sharedChildPairs: pairs, updatedAt: Date.now() };
      await tx.set('partnerLinks', link.id, next);
      return { saved: true, sharedChildPairs: pairs };
    });
  }

  async function unlinkPartnerNetwork(userId, data) {
    if (!validId(data.linkId)) failure('VALIDATION_ERROR', '联结标识不正确');
    return store.transaction(async tx => {
      const link = await tx.get('partnerLinks', data.linkId);
      if (!link || !['pending', 'active'].includes(link.status)) failure('NOT_FOUND', '联结不存在');
      const side = data.familyId === link.familyB ? link.familyB : link.familyA;
      await familyFor(tx, side, userId, true);
      await tx.set('partnerLinks', link.id, { ...link, status: 'unlinked', updatedAt: Date.now() });
      if (audit) {
        await audit.record(tx, {
          familyId: side,
          scope: 'family',
          actorId: userId,
          action: 'partner_link_removed',
          summary: '解除了伴侣关系网联结，双方家庭独立保留'
        });
      }
      return { unlinked: true };
    });
  }

  // Returns bilateral linked family tree with couple at center and deduplicated shared children.
  // Both families remain independent; private stories remain governed by each family's permissions.
  async function partnerLinkedTree(userId, data) {
    const { family } = await familyFor(store, data.familyId, userId, false);
    const link = data.linkId && (await store.get('partnerLinks', data.linkId));
    if (!link || link.status !== 'active' || ![link.familyA, link.familyB].includes(family.id)) {
      failure('NOT_FOUND', '伴侣关系网联结未激活');
    }
    const [famA, famB] = await Promise.all([store.get('families', link.familyA), store.get('families', link.familyB)]);
    if (!famA || !famB || famA.mergedInto || famB.mergedInto) failure('CONFLICT', '关联家庭状态已变更');

    const [headsA, headsB] = await Promise.all([
      store.all('people', { familyId: famA.id }),
      store.all('people', { familyId: famB.id })
    ]);
    const treeA = treeCatalog(famA, headsA.map(h => ({ id: h.id, gender: h.person.gender })));
    const treeB = treeCatalog(famB, headsB.map(h => ({ id: h.id, gender: h.person.gender })));

    const childAlias = new Map((link.sharedChildPairs || []).map(p => [p.childBId, p.childAId]));
    const sharedAIds = new Set((link.sharedChildPairs || []).map(p => p.childAId));
    const mapId = nodeId => childAlias.get(nodeId) || nodeId;

    const people = [];
    for (const h of headsA) {
      if (h.mergedPersonId) continue;
      const isCenter = h.id === link.personAId || sharedAIds.has(h.id);
      people.push({
        id: h.id,
        name: h.person.name,
        gender: h.person.gender || '',
        birthYear: h.person.birthYear || null,
        deceased: !!h.person.deceased,
        isSelf: h.claimedBy === userId,
        familyId: famA.id,
        familyTag: sharedAIds.has(h.id) ? '共同子女' : famA.name,
        side: isCenter ? 'center' : 'left'
      });
    }
    for (const h of headsB) {
      if (h.mergedPersonId || childAlias.has(h.id)) continue;
      const isCenter = h.id === link.personBId;
      people.push({
        id: h.id,
        name: h.person.name,
        gender: h.person.gender || '',
        birthYear: h.person.birthYear || null,
        deceased: !!h.person.deceased,
        isSelf: h.claimedBy === userId,
        familyId: famB.id,
        familyTag: famB.name,
        side: isCenter ? 'center' : 'right'
      });
    }

    const edges = [];
    const seen = new Set();
    const pushEdge = (e) => {
      const source = mapId(e.source);
      const target = mapId(e.target);
      if (source === target) return;
      const sig = e.type + ':' + (e.type === 'spouse' ? [source, target].sort() : [source, target]).join(':');
      if (seen.has(sig)) return;
      seen.add(sig);
      edges.push({ ...e, source, target });
    };
    for (const e of treeA.edges || []) pushEdge(e);
    for (const e of treeB.edges || []) pushEdge(e);
    pushEdge({ id: 'partner_spouse_' + link.id, type: 'spouse', source: link.personAId, target: link.personBId });

    const treePlaceholders = [
      ...(treeA.treePlaceholders || []),
      ...(treeB.treePlaceholders || []).map(p => ({ ...p, child: mapId(p.child) }))
    ];

    return {
      linkId: link.id,
      familyA: { id: famA.id, name: famA.name, personId: link.personAId },
      familyB: { id: famB.id, name: famB.name, personId: link.personBId },
      coupleIds: [link.personAId, link.personBId],
      sharedChildPairs: link.sharedChildPairs || [],
      people,
      edges,
      treePlaceholders,
      otherRelations: [],
      treeGenderHints: { ...(treeB.treeGenderHints || {}), ...(treeA.treeGenderHints || {}) }
    };
  }

  return {
    actions: {
      listPartnerLinks,
      requestPartnerLink,
      respondPartnerLink,
      updatePartnerSharedChildren,
      unlinkPartnerNetwork,
      partnerLinkedTree
    }
  };
}

module.exports = { createPartnerLinks };
