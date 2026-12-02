const { failure } = require('./shared/services/operations');
const { treeCatalog } = require('./familyTree');
const { DAY } = require('./familyGovernance');
const crypto = require('node:crypto');
const unique = (a) => [...new Set(a)];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function createMerges({ store, id, governance, stateFor, writeChunks }) {
  const { familyFor, familyByCode, adminId, memberKey } = governance;
  function check(actor, expected) {
    if (actor !== expected) failure('FORBIDDEN', '请由对应家庭管理员操作');
  }
  function notify(tx, userId, familyId, job, title) {
    const key = id('notice', job.id + ':' + job.status + ':' + userId);
    return tx.set('familyNotices', key, {
      id: key,
      kind: 'family',
      familyId,
      userId,
      title,
      dueAt: Date.now(),
      read: false
    });
  }
  async function targetFamily(tx, data) {
    if (!data.invite) return familyByCode(tx, String(data.code || ''));
    const [familyId, secret] = String(data.invite).split('.');
    if (!/^[a-f0-9]{48}$/.test(secret || '')) failure('NOT_FOUND', '邀请已失效');
    const origin = await tx.get('families', familyId),
      family = origin && origin.mergedInto ? await tx.get('families', origin.mergedInto) : origin;
    const invite = family && (family.invites || []).find((i) => i.id === id('invite', secret));
    if (!invite || invite.usedBy || invite.revoked || invite.expiresAt <= Date.now() || family.mergeLock)
      failure('NOT_FOUND', '邀请已失效');
    return family;
  }
  async function startMerge(userId, data) {
    const b = await targetFamily(store, data);
    let a = (await familyFor(store, data.familyId, userId, true)).family;
    if (a.id === b.id) failure('VALIDATION_ERROR', '请选择另一个家庭');
    const second = await adminId(b),
      key = id('merge', crypto.randomBytes(16).toString('hex'));
    return store.transaction(async (tx) => {
      a = (await familyFor(tx, a.id, userId, true)).family;
      const target = await targetFamily(tx, data);
      if (
        target.id !== b.id ||
        a.handover ||
        target.handover ||
        (target.adminId && target.adminId !== second)
      )
        failure('CONFLICT', '家庭信息已变更');
      for (const f of [a, target])
        if (f.mergeId) {
          const prev = await tx.get('merges', f.mergeId);
          if (
            prev &&
            !['reverted', 'declined'].includes(prev.status) &&
            !(prev.status === 'done' && prev.completedAt + 7 * DAY <= Date.now())
          )
            failure('CONFLICT', '已有合并流程，请先处理');
        }
      if (second === userId) failure('VALIDATION_ERROR', '合并需要两个家庭的管理员分别确认');
      const job = {
        id: key,
        status: 'pending',
        a: a.id,
        b: b.id,
        adminA: userId,
        adminB: second,
        createdAt: Date.now()
      };
      await tx.set('merges', key, job);
      await tx.set('families', a.id, { ...a, adminId: userId, mergeId: key });
      await tx.set('families', b.id, { ...target, adminId: second, mergeId: key });
      await notify(tx, second, b.id, job, a.name + '申请合并家庭');
      return { id: key };
    });
  }
  async function jobFor(tx, userId, key) {
    const job = await tx.get('merges', key);
    if (!job || ![job.adminA, job.adminB].includes(userId)) failure('FORBIDDEN', '没有这项合并的访问权限');
    return job;
  }
  async function respondMerge(userId, data) {
    return store.transaction(async (tx) => {
      const job = await jobFor(tx, userId, data.id);
      if (job.status !== 'pending' && !(job.status === 'pairing' && !data.approve))
        failure('CONFLICT', '申请已处理');
      const a = await tx.get('families', job.a),
        b = await tx.get('families', job.b);
      if (!data.approve) {
        await tx.set('merges', job.id, { ...job, status: 'declined' });
        await tx.set('families', a.id, { ...a, mergeId: null });
        await tx.set('families', b.id, { ...b, mergeId: null });
      } else {
        check(userId, job.adminB);
        check(a.adminId, job.adminA);
        check(b.adminId, job.adminB);
        const name = String(data.name || a.name).trim();
        if (!name || name.length > 40 || ![job.adminA, job.adminB].includes(data.adminId))
          failure('VALIDATION_ERROR', '请选择管理员和家庭名称');
        const approved = { ...job, status: 'pairing', name, adminId: data.adminId };
        await tx.set('merges', job.id, approved);
        await notify(tx, job.adminA, a.id, approved, '请核对合并的人物和管理员');
      }
      return { saved: true };
    });
  }
  async function mergeDetail(userId, data) {
    const j = await jobFor(store, userId, data.id);
    const [a, b] = await Promise.all([store.get('families', j.a), store.get('families', j.b)]);
    const out = {
      id: j.id,
      status: j.status,
      aName: a.name,
      bName: b.name,
      name: j.name || a.name,
      adminId: j.adminId || '',
      adminA: j.adminA,
      adminB: j.adminB,
      canUndo: j.status === 'done' && Date.now() < j.completedAt + 7 * DAY && j.adminId === userId,
      progress: j.index || 0,
      total: j.work ? j.work.length : 0
    };
    if (j.status === 'pairing' && userId === j.adminA) {
      async function profiles(f) {
        return Promise.all(
          f.personIds.map(async (key) => {
            const h = await store.get('people', key);
            return { id: key, name: h.person.name, year: h.person.birthYear || 0 };
          })
        );
      }
      const [left, right] = await Promise.all([profiles(a), profiles(b)]);
      const treeA = treeCatalog(a),
        treeB = treeCatalog(b);
      const structure = (tree, key) =>
        tree.edges
          .filter((e) => e.source === key || e.target === key)
          .map((e) => e.type + (e.type === 'parent' ? (e.source === key ? 'up' : 'down') : ''))
          .sort()
          .join(',');
      out.left = left;
      out.right = right.map((p) => ({
        ...p,
        recommended:
          (
            left.find(
              (k) =>
                k.name === p.name &&
                (!k.year || !p.year || Math.abs(k.year - p.year) <= 1) &&
                structure(treeA, k.id) === structure(treeB, p.id)
            ) || {}
          ).id || ''
      }));
    }
    return out;
  }
  async function confirmMerge(userId, data) {
    const j = await jobFor(store, userId, data.id);
    check(userId, j.adminA);
    if (j.status !== 'pairing' || !Array.isArray(data.pairs)) failure('CONFLICT', '请刷新人物配对');
    const [a, b] = await Promise.all([store.get('families', j.a), store.get('families', j.b)]);
    const pairs = Object.fromEntries(data.pairs.map((p) => [p.b, p.a]));
    if (
      Object.keys(pairs).length !== data.pairs.length ||
      unique(Object.values(pairs)).length !== data.pairs.length ||
      data.pairs.some((p) => !a.personIds.includes(p.a) || !b.personIds.includes(p.b))
    )
      failure('VALIDATION_ERROR', '每个人物只能配对一次');
    const duplicates = await Promise.all(
      data.pairs.map(async (p) => [await store.get('people', p.a), await store.get('people', p.b)])
    );
    for (const [dest, src] of duplicates) {
      if (dest.claimedBy && src.claimedBy && dest.claimedBy !== src.claimedBy)
        failure('CONFLICT', '两边已由不同成员认领，请调整配对');
      const [x, y] = await Promise.all([stateFor(dest), stateFor(src)]);
      for (const k of ['events', 'records', 'batches'])
        if (
          y[k].some(
            (v) =>
              x[k].some((w) => w.id === v.id) &&
              !same(
                x[k].find((w) => w.id === v.id),
                { ...v, personId: dest.id }
              )
          )
        )
          failure('CONFLICT', '故事标识重复，请保留两个人物');
      if (dest.nodeCount + src.nodeCount > 100)
        failure('NODE_LIMIT', '合并后的故事超过当前人物容量，请保留两个人物');
    }
    await store.transaction(async (tx) => {
      const current = await jobFor(tx, userId, j.id);
      if (current.status !== 'pairing') failure('CONFLICT', '合并状态已变化');
      const fa = await tx.get('families', j.a),
        fb = await tx.get('families', j.b);
      check(fa.adminId, j.adminA);
      check(fb.adminId, j.adminB);
      if (!same(a, fa) || !same(b, fb)) failure('CONFLICT', '家庭成员或关系已变化，请重新核对');
      await tx.set('families', j.a, { ...fa, mergeLock: j.id });
      await tx.set('families', j.b, { ...fb, mergeLock: j.id });
      await tx.set('merges', j.id, { ...current, status: 'approved', pairs });
    });
    return prepare(await store.get('merges', j.id));
  }
  async function prepare(j) {
    const b = await store.get('families', j.b),
      pairs = j.pairs;
    const members = await store.all('memberships', { familyId: b.id });
    const aMembers = await store.all('memberships', { familyId: j.a });
    const legacyOwner = (ms) => {
      const m =
        ms.find((u) => u.ownsLegacyArchives === true) ||
        ms.find((u) => u.role === 'owner' && u.ownsLegacyArchives !== false);
      return m && m.userId;
    };
    const legacyA = legacyOwner(aMembers) || j.adminA,
      legacyB = legacyOwner(members) || j.adminB;
    const work = b.personIds.map((key) => ({ kind: 'person', key }));
    for (const m of members) work.push({ kind: 'member', key: m.userId });
    for (const collection of [
      'assets',
      'comments',
      'shares',
      'reminders',
      'prompts',
      'joinRequests',
      'storyLikes',
      'storyNotices'
    ]) {
      const rows = await store.all(collection, { familyId: b.id });
      for (const r of rows) work.push({ kind: 'linked', collection, key: r._key });
      if (['shares', 'reminders', 'prompts'].includes(collection))
        for (const pid of Object.keys(pairs)) {
          const extras = await store.all(collection, { personId: pid });
          for (const r of extras)
            if (!rows.some((v) => v._key === r._key)) work.push({ kind: 'linked', collection, key: r._key });
        }
    }
    work.push({ kind: 'finish', key: j.id });
    return store.transaction(async (tx) => {
      const current = await tx.get('merges', j.id);
      if (current.status !== 'approved') return { status: current.status };
      await tx.set('merges', j.id, { ...current, status: 'migrating', work, legacyA, legacyB, index: 0 });
      return { saved: true };
    });
  }
  function rowsMerged(first, second, dest) {
    const result = { ...first };
    for (const k of ['records', 'batches', 'events']) {
      const old = new Set(first[k].map((x) => x.id));
      result[k] = first[k].concat(
        second[k].filter((x) => !old.has(x.id)).map((x) => ({ ...x, personId: dest }))
      );
    }
    if (!result.museum && second.museum) result.museum = { ...second.museum, personId: dest };
    return result;
  }
  async function advance(userId, data) {
    let j = await jobFor(store, userId, data.id);
    if (j.status === 'approved') {
      await prepare(j);
      return { status: 'migrating' };
    }
    if (j.status === 'done' || j.status === 'reverted') return { status: j.status };
    if (j.status === 'reverting') return undoStep(j);
    if (j.status !== 'migrating') failure('CONFLICT', '请先确认人物配对');
    const step = j.work[j.index],
      mapped = j.pairs[step.key];
    let combined, left, right;
    if (step.kind === 'person' && mapped) {
      [left, right] = await Promise.all([store.get('people', mapped), store.get('people', step.key)]);
      const [a, b] = await Promise.all([stateFor(left), stateFor(right)]);
      combined = await writeChunks(mapped, rowsMerged(a, b, mapped));
    }
    return store.transaction(async (tx) => {
      const job = await tx.get('merges', j.id);
      if (job.index !== j.index || job.status !== j.status) return { status: job.status };
      const changes = [];
      async function set(collection, key, patch) {
        const before = await tx.get(collection, key);
        const after = patch === null ? null : { ...before, ...patch };
        if (same(before, after)) return;
        if (before && after) {
          const fields = Object.keys(patch).filter((k) => !same(before[k], after[k]));
          const selected = (row) =>
            Object.fromEntries(fields.filter((k) => k in row).map((k) => [k, row[k]]));
          changes.push({ collection, key, before: selected(before), after: selected(after) });
        } else changes.push({ collection, key, before, after });
        if (after) await tx.set(collection, key, after);
        else await tx.remove(collection, key);
      }
      const resolve = (key) => j.pairs[key] || key;
      if (step.kind === 'person') {
        const h = await tx.get('people', step.key);
        if (mapped) {
          const d = await tx.get('people', mapped);
          if (d.revision !== left.revision || h.revision !== right.revision)
            failure('CONFLICT', '故事有变化，请重试');
          await set('people', mapped, {
            chunks: combined,
            revision: d.revision + 1,
            nodeCount: d.nodeCount + h.nodeCount,
            ownerId: d.ownerId || j.legacyA,
            claimedBy: d.claimedBy || h.claimedBy || null,
            recordAuthors: { ...h.recordAuthors, ...d.recordAuthors }
          });
          await set('people', h.id, { mergedPersonId: mapped });
        } else await set('people', h.id, { familyId: j.a, ownerId: h.ownerId || j.legacyB });
      } else if (step.kind === 'linked') {
        const row = await tx.get(step.collection, step.key);
        if (row)
          await set(step.collection, step.key, {
            ...(row.familyId ? { familyId: j.a } : {}),
            ...(row.personId ? { personId: resolve(row.personId) } : {})
          });
      } else if (step.kind === 'member') {
        const user = await tx.get('users', step.key),
          old = await tx.get('memberships', memberKey(j.b, step.key)),
          dst = await tx.get('memberships', memberKey(j.a, step.key));
        const grants = { ...(dst && dst.grants) };
        const rank = { none: 0, view: 1, edit: 2, contribute: 2 };
        function grant(key, permission) {
          if ((rank[grants[key]] || 0) < rank[permission]) grants[key] = permission;
        }
        for (const [k, v] of Object.entries(old.grants || {})) grant(resolve(k), v);
        for (const [b, a] of Object.entries(j.pairs)) {
          const h = await tx.get('people', b);
          if ((h.ownerId || j.legacyB) === step.key) grant(a, 'contribute');
        }
        await set('memberships', memberKey(j.a, step.key), {
          ...old,
          ...dst,
          familyId: j.a,
          userId: step.key,
          grants,
          personId: (dst && dst.personId) || resolve(old.personId) || null,
          role: step.key === j.adminId ? 'owner' : 'member',
          ownsLegacyArchives: dst
            ? dst.ownsLegacyArchives === undefined
              ? dst.role === 'owner'
              : dst.ownsLegacyArchives
            : false
        });
        await set('users', step.key, { familyIds: unique(user.familyIds.map((v) => (v === j.b ? j.a : v))) });
        await set('memberships', memberKey(j.b, step.key), null);
      } else {
        const a = await tx.get('families', j.a),
          b = await tx.get('families', j.b),
          at = treeCatalog(a),
          bt = treeCatalog(b);
        const edges = [],
          seen = new Set();
        for (const e of [...at.edges, ...bt.edges]) {
          const source = resolve(e.source),
            target = resolve(e.target);
          if (source === target) continue;
          const signature =
            e.type + ':' + (e.type === 'spouse' ? [source, target].sort() : [source, target]).join(':');
          if (!seen.has(signature)) {
            edges.push({ ...e, source, target });
            seen.add(signature);
          }
        }
        const old = await tx.get('memberships', memberKey(j.a, j.adminA));
        await set('memberships', memberKey(j.a, j.adminA), {
          role: j.adminA === j.adminId ? 'owner' : 'member',
          ownsLegacyArchives: old.ownsLegacyArchives !== false
        });
        await set('families', a.id, {
          name: j.name,
          adminId: j.adminId,
          personIds: unique([...a.personIds, ...b.personIds.map(resolve)]),
          edges,
          otherRelations: [
            ...at.otherRelations,
            ...bt.otherRelations.map((r) => ({ ...r, source: resolve(r.source), target: resolve(r.target) }))
          ],
          treePlaceholders: [
            ...at.treePlaceholders,
            ...bt.treePlaceholders.map((p) => ({ ...p, child: resolve(p.child) }))
          ],
          treeGenderHints: {
            ...Object.fromEntries(Object.entries(bt.treeGenderHints).map(([k, v]) => [resolve(k), v])),
            ...at.treeGenderHints
          },
          joinRequests: [...(a.joinRequests || []), ...(b.joinRequests || [])],
          anniversaries: [
            ...(a.anniversaries || []),
            ...(b.anniversaries || []).map((r) => ({ ...r, personId: resolve(r.personId) || null }))
          ],
          invites: [
            ...(a.invites || []),
            ...(b.invites || []).map((i) => ({
              ...i,
              target: resolve(i.target),
              claimPersonId: resolve(i.claimPersonId) || null
            }))
          ],
          mergeLock: null
        });
        await set('families', b.id, { mergedInto: a.id, mergeLock: null });
      }
      await tx.set('merges', id('log', j.id + ':' + j.index), { changes });
      const next = { ...j, index: j.index + 1 };
      if (next.index === j.work.length) {
        next.status = 'done';
        next.completedAt = Date.now();
        for (const u of [j.adminA, j.adminB]) await notify(tx, u, j.a, next, '家庭合并已完成');
      }
      await tx.set('merges', j.id, next);
      return { status: next.status };
    });
  }
  async function revertMerge(userId, data) {
    return store.transaction(async (tx) => {
      const j = await jobFor(tx, userId, data.id);
      check(userId, j.adminId);
      if (j.status !== 'done' || Date.now() > j.completedAt + 7 * DAY) failure('CONFLICT', '撤销期已结束');
      const a = await tx.get('families', j.a),
        b = await tx.get('families', j.b);
      check(userId, a.adminId);
      await tx.set('families', j.a, { ...a, mergeLock: j.id });
      await tx.set('families', j.b, { ...b, mergeLock: j.id });
      await tx.set('merges', j.id, { ...j, status: 'reverting' });
      return { saved: true };
    });
  }
  // Keep edits made during the seven-day window with their original story,
  // including follow-up recordings and new material attached to that story.
  async function splitPair(j, sourceId, destinationId, log) {
    const [src, dst] = await Promise.all([store.get('people', sourceId), store.get('people', destinationId)]);
    const [original, merged] = await Promise.all([stateFor(src), stateFor(dst)]);
    const events = new Set(original.events.map((x) => x.id)),
      records = new Set(original.records.map((x) => x.id));
    for (const event of merged.events.filter((e) => events.has(e.id))) {
      for (const part of [...(event.supplements || []), ...(event.corrections || [])])
        if (part.recordId) records.add(part.recordId);
    }
    for (const row of merged.records)
      if (events.has(row.targetEventId) || (row.correction && events.has(row.correction.eventId)))
        records.add(row.id);
    for (const row of merged.records)
      if (row.guidanceParent && records.has(row.guidanceParent.recordId)) records.add(row.id);
    for (const e of merged.events) if (records.has(e.recordId)) events.add(e.id);
    const a = { ...merged },
      b = { ...original };
    const filters = {
      records: (x) => records.has(x.id),
      events: (x) => events.has(x.id),
      batches: (x) => records.has(x.recordId)
    };
    for (const k of Object.keys(filters)) {
      a[k] = merged[k].filter((x) => !filters[k](x));
      b[k] = merged[k].filter(filters[k]).map((x) => ({ ...x, personId: sourceId }));
    }
    const assets = new Set(
      b.records.flatMap((r) => [r.audioAssetId, ...(r.photos || []).map((p) => p.assetId)]).filter(Boolean)
    );
    for (const collection of ['assets', 'comments', 'shares', 'reminders', 'storyLikes', 'storyNotices']) {
      const rows = await store.all(collection, { personId: destinationId });
      for (const row of rows)
        if (collection === 'assets' ? assets.has(row.id) : events.has(row.eventId)) {
          await store.transaction(async (tx) => {
            const live = await tx.get('merges', j.id);
            if (live.status !== 'reverting' || live.index !== j.index) return;
            const v = await tx.get(collection, row._key);
            if (v && v.personId === destinationId)
              await tx.set(collection, row._key, {
                ...v,
                personId: sourceId,
                ...(v.familyId ? { familyId: j.b } : {})
              });
          });
        }
    }
    const [aChunks, bChunks] = await Promise.all([writeChunks(destinationId, a), writeChunks(sourceId, b)]);
    const count = (s) => s.events.filter((e) => e.status === 'confirmed').length;
    const authors = dst.recordAuthors || {};
    const slice = (s) =>
      Object.fromEntries(s.records.filter((r) => authors[r.id]).map((r) => [r.id, authors[r.id]]));
    const mergeRev = log.changes.find((c) => c.collection === 'people' && c.key === destinationId).after
      .revision;
    return {
      [src.id]: {
        chunks: bChunks,
        nodeCount: count(b),
        recordAuthors: slice(b),
        revision: src.revision + 1,
        deletedRecords: unique([
          ...(src.deletedRecords || []),
          ...(dst.deletedRecords || []).filter((k) => records.has(k))
        ]),
        updatedAt: Date.now()
      },
      [dst.id]: {
        chunks: aChunks,
        nodeCount: count(a),
        recordAuthors: slice(a),
        revision: dst.revision + 1,
        excludedRevisions: [...(dst.excludedRevisions || []), [mergeRev, dst.revision]],
        updatedAt: Date.now()
      }
    };
  }
  async function undoStep(j) {
    const step = j.work[j.index - 1],
      pair = step.kind === 'person' && j.pairs[step.key];
    const log = await store.get('merges', id('log', j.id + ':' + (j.index - 1)));
    const split = pair ? await splitPair(j, step.key, pair, log) : {};
    return store.transaction(async (tx) => {
      const current = await tx.get('merges', j.id);
      if (current.index !== j.index || current.status !== 'reverting') return { status: current.status };
      for (const c of [...log.changes].reverse()) {
        const row = await tx.get(c.collection, c.key);
        if (!row && c.before && c.after) continue;
        if (!c.before) {
          // A membership created solely for the merged household ends here.
          // Its pre-merge membership is restored by the adjacent journal entry.
          if (row) await tx.remove(c.collection, c.key);
          continue;
        }
        const restored = { ...row };
        for (const k of unique([...Object.keys(c.before), ...Object.keys(c.after || {})])) {
          if (split[c.key] && k in split[c.key]) continue;
          if (k === 'mergeLock' || same(c.before[k], c.after && c.after[k])) continue;
          if (row && !same(row[k], c.after && c.after[k])) {
            if (Array.isArray(row[k]) && Array.isArray(c.after[k])) {
              const identity = (x) => (typeof x === 'object' ? x.id : x);
              const previous = c.before[k] || [],
                was = new Map(previous.map((x) => [identity(x), x]));
              const added = new Set(c.after[k].map(identity).filter((key) => !was.has(key)));
              const afterKeys = new Set(c.after[k].map(identity));
              restored[k] = row[k]
                .filter((x) => !added.has(identity(x)))
                .concat(previous.filter((x) => !afterKeys.has(identity(x))));
              continue;
            }
            if (k === 'grants' || k === 'grantVersions' || k === 'treeGenderHints') {
              const diff = { ...row[k] };
              for (const [id, value] of Object.entries(c.after[k] || {}))
                if (same(diff[id], value)) {
                  if (c.before[k] && id in c.before[k]) diff[id] = c.before[k][id];
                  else delete diff[id];
                }
              restored[k] = diff;
            }
            continue;
          }
          if (k in c.before) restored[k] = c.before[k];
          else delete restored[k];
        }
        await tx.set(c.collection, c.key, { ...restored, ...split[c.key] });
      }
      const next = { ...j, index: j.index - 1 };
      if (!next.index) {
        next.status = 'reverted';
        for (const key of [j.a, j.b]) {
          const f = await tx.get('families', key);
          await tx.set('families', key, { ...f, mergeLock: null, mergeId: null });
        }
      }
      await tx.set('merges', j.id, next);
      return { status: next.status };
    });
  }
  return { startMerge, respondMerge, mergeDetail, confirmMerge, advanceMerge: advance, revertMerge };
}
module.exports = { createMerges };
