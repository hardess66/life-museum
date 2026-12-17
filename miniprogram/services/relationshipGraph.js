const { createTreeRules } = require('./familyTreeRules');
const { THEME } = require('./theme');
// Local keys identify preview nodes only. Persisted edges always come from the server.
const { treeCatalog } = createTreeRules((...parts) => parts.map(encodeURIComponent).join(':'));

const KIN_CATEGORIES = {
  self: '当前对象',
  direct: '直系血亲',
  collateral: '旁系血亲',
  spouse: '配偶',
  inlaw: '姻亲',
  other: '其他亲属'
};

// Retained as exported constant for compatibility; actual visual lines use semantic focus/muted tones.
const TRACK_COLORS = [
  THEME.tree.lineDefault,
  THEME.tree.lineDefault,
  THEME.tree.lineDefault,
  THEME.tree.lineDefault,
  THEME.tree.lineDefault,
  THEME.tree.lineDefault
];

const NODE_W = 122;
const NODE_H = 66;
const COUPLE_GAP = 148;
const SIBLING_GAP = 148;
const FAMILY_GAP = 176;
const COMP_GAP = 196;
const LEVEL_H = 158;
const PAD_X = 110;
const PAD_RIGHT = 80;
const PAD_Y = 72;

const RELATIVE_GEN_LABELS = {
  '-4': '高祖辈',
  '-3': '曾祖辈',
  '-2': '祖辈',
  '-1': '父辈',
  0: '同辈',
  1: '子辈',
  2: '孙辈',
  3: '曾孙辈',
  4: '玄孙辈'
};

function relativeGenerationLabel(level, focusLevel) {
  if (typeof focusLevel !== 'number') return '第 ' + (level + 1) + ' 代';
  const diff = level - focusLevel;
  if (Object.prototype.hasOwnProperty.call(RELATIVE_GEN_LABELS, String(diff))) {
    return RELATIVE_GEN_LABELS[String(diff)];
  }
  return '第 ' + (level + 1) + ' 代';
}

function isBirthEdge(edge) {
  return edge && edge.type === 'parent' && edge.kind !== 'adoptive' && edge.kind !== 'step';
}

function avg(arr) {
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function roundHalf(v) {
  return Math.round(v * 2) / 2;
}

/**
 * Weighted BFS generation assignment (parent = +1, spouse = 0) with exact conflict cycle tracing.
 */
function computeGenerations(peopleList, edges) {
  const byId = new Map(peopleList.map((p) => [p.id, p]));
  const adj = new Map(peopleList.map((p) => [p.id, []]));
  for (const e of edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) continue;
    const w = e.type === 'parent' ? 1 : 0;
    adj.get(e.source).push({ id: e.target, w, edge: e });
    adj.get(e.target).push({ id: e.source, w: -w, edge: e });
  }

  const levels = new Map();
  const compOf = new Map();
  const parentInBfs = new Map();
  const conflicts = [];
  const conflictEdgeIds = new Set();
  const conflictNodeIds = new Set();
  let compId = 0;

  for (const p of peopleList) {
    if (levels.has(p.id)) continue;
    const queue = [p.id];
    levels.set(p.id, 0);
    compOf.set(p.id, compId);
    parentInBfs.set(p.id, null);
    let minL = 0;

    for (let i = 0; i < queue.length; i++) {
      const u = queue[i];
      const lu = levels.get(u);
      for (const n of adj.get(u)) {
        if (!levels.has(n.id)) {
          const lv = lu + n.w;
          levels.set(n.id, lv);
          compOf.set(n.id, compId);
          parentInBfs.set(n.id, { prev: u, edge: n.edge });
          queue.push(n.id);
          if (lv < minL) minL = lv;
        } else {
          const actualDiff = levels.get(n.id) - lu;
          if (actualDiff !== n.w && !conflictEdgeIds.has(n.edge.id)) {
            conflictEdgeIds.add(n.edge.id);
            const pathU = [];
            let cur = u;
            while (cur) {
              pathU.push(cur);
              const info = parentInBfs.get(cur);
              cur = info ? info.prev : null;
            }
            const setU = new Set(pathU);
            const pathV = [];
            cur = n.id;
            while (cur && !setU.has(cur)) {
              pathV.push(cur);
              const info = parentInBfs.get(cur);
              cur = info ? info.prev : null;
            }
            const lca = cur;
            const cycleNodes = [];
            for (const x of pathU) {
              cycleNodes.push(x);
              if (x === lca) break;
            }
            for (let j = pathV.length - 1; j >= 0; j--) cycleNodes.push(pathV[j]);
            const cycleEdges = [n.edge.id];
            const collectTreeEdges = (start) => {
              let x = start;
              while (x && x !== lca) {
                const info = parentInBfs.get(x);
                if (info) {
                  cycleEdges.push(info.edge.id);
                  x = info.prev;
                } else break;
              }
            };
            collectTreeEdges(u);
            collectTreeEdges(n.id);
            cycleNodes.forEach((cid) => conflictNodeIds.add(cid));
            cycleEdges.forEach((eid) => conflictEdgeIds.add(eid));
            conflicts.push({
              edge: n.edge,
              expectedDiff: n.w,
              actualDiff,
              cycleNodes,
              cycleNames: cycleNodes.map((cid) => (byId.get(cid) && byId.get(cid).name) || cid),
              cycleEdges
            });
          }
        }
      }
    }
    for (const id of queue) levels.set(id, levels.get(id) - minL);
    compId++;
  }

  return { levels, compOf, compCount: compId, conflicts, conflictEdgeIds, conflictNodeIds };
}

/**
 * Union Node model: abstracts each married couple or childbearing unit into an explicit virtual node.
 * Supports double-lineage, multi-marriage chains, adoptive, and step relationships cleanly.
 */
function buildUnionModel(peopleList, edges, levels) {
  const byId = new Map(peopleList.map((p) => [p.id, p]));
  const spouseEdges = edges.filter((e) => e.type === 'spouse' && byId.has(e.source) && byId.has(e.target));
  const parentEdges = edges.filter((e) => e.type === 'parent' && byId.has(e.source) && byId.has(e.target));

  // Keep edges consistent with assigned generation levels (skip conflict edges during layout).
  const validSpouse = spouseEdges.filter((e) => levels.get(e.source) === levels.get(e.target));
  const validParent = parentEdges.filter((e) => levels.get(e.target) === levels.get(e.source) + 1);

  const unions = new Map();
  const ensureUnion = (parentIds, isMarried, meta = {}) => {
    const sorted = [...new Set(parentIds)].sort();
    const key = 'U:' + sorted.join('|');
    if (!unions.has(key)) {
      unions.set(key, {
        id: key,
        parents: sorted,
        level: levels.get(sorted[0]),
        isMarried: !!isMarried,
        marriageLabel: meta.marriageLabel || '',
        edgeId: meta.edgeId || '',
        children: [],
        x: 0,
        y: 0
      });
    } else if (isMarried) {
      const u = unions.get(key);
      u.isMarried = true;
      if (meta.marriageLabel) u.marriageLabel = meta.marriageLabel;
      if (meta.edgeId && !u.edgeId) u.edgeId = meta.edgeId;
    }
    return unions.get(key);
  };

  for (const e of validSpouse) {
    ensureUnion([e.source, e.target], true, { marriageLabel: e.marriageLabel || '', edgeId: e.id });
  }

  const parentsByChild = new Map();
  for (const e of validParent) {
    if (!parentsByChild.has(e.target)) parentsByChild.set(e.target, []);
    parentsByChild.get(e.target).push(e);
  }

  const childToUnions = new Map();
  for (const [childId, pEdges] of parentsByChild.entries()) {
    const byKind = new Map();
    for (const e of pEdges) {
      const k = e.kind || 'birth';
      if (!byKind.has(k)) byKind.set(k, []);
      byKind.get(k).push(e.source);
    }
    // If a child has a single step parent married to one of their birth parents, bind step edge to that household.
    if (byKind.has('step') && byKind.get('step').length === 1 && byKind.has('birth')) {
      const sp = byKind.get('step')[0];
      const birthParents = byKind.get('birth');
      const marriedBirth = birthParents.find((bp) =>
        validSpouse.some((se) => (se.source === sp && se.target === bp) || (se.source === bp && se.target === sp))
      );
      if (marriedBirth) byKind.set('step', [sp, marriedBirth]);
    }
    const uList = [];
    for (const [kind, pIds] of byKind.entries()) {
      // Group co-parents if married to each other, else split unlinked parents into separate unions.
      const remaining = [...new Set(pIds)];
      const grouped = [];
      const used = new Set();
      for (const pid of remaining) {
        if (used.has(pid)) continue;
        used.add(pid);
        const spouse = remaining.find(
          (other) =>
            !used.has(other) &&
            validSpouse.some((se) => (se.source === pid && se.target === other) || (se.source === other && se.target === pid))
        );
        if (spouse) {
          used.add(spouse);
          grouped.push([pid, spouse]);
        } else {
          grouped.push([pid]);
        }
      }
      // If exactly two co-parents share a child without an explicit spouse edge, keep them in one parenting union.
      if (grouped.length === 2 && grouped[0].length === 1 && grouped[1].length === 1) {
        const u = ensureUnion([grouped[0][0], grouped[1][0]], false);
        u.children.push({ id: childId, kind });
        uList.push({ union: u, kind });
      } else {
        for (const grp of grouped) {
          const u = ensureUnion(grp, false);
          u.children.push({ id: childId, kind });
          uList.push({ union: u, kind });
        }
      }
    }
    childToUnions.set(childId, uList);
  }

  return { validSpouse, validParent, unions: [...unions.values()], unionById: unions, childToUnions };
}

function countExactCrossings(parentRoutes) {
  let count = 0;
  const byLevel = new Map();
  for (const r of parentRoutes) {
    if (!byLevel.has(r.level)) byLevel.set(r.level, []);
    byLevel.get(r.level).push(r);
  }
  for (const list of byLevel.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i],
          b = list[j];
        const du = a.ux - b.ux;
        const dc = a.cx - b.cx;
        if ((du < -1 && dc > 1) || (du > 1 && dc < -1)) count++;
      }
    }
  }
  return count;
}

function graph(family, options = {}) {
  const tree = treeCatalog(family, family.people);
  const hints = tree.treeGenderHints || {};
  const people = (family.people || []).map((p) => {
    const detail = p.person || {};
    return {
      id: p.id,
      name: p.name,
      initial: p.name.slice(0, 1),
      gender: p.gender || detail.gender || hints[p.id] || '',
      birthYear: p.birthYear || detail.birthYear || null,
      birthDate: p.birthDate || detail.birthDate || '',
      deathDate: p.deathDate || detail.deathDate || '',
      deceased: !!(p.deceased || detail.deceased),
      isSelf: !!p.isSelf,
      claimed: !!p.claimed,
      permission: p.permission || 'none',
      canInvite: !!p.canInvite,
      nodeCount: Number(p.nodeCount || 0),
      occupation: p.occupation || detail.occupation || '',
      birthPlace: p.birthPlace || detail.birthPlace || '',
      identityTags: Array.isArray(p.identityTags)
        ? p.identityTags
        : Array.isArray(detail.identityTags)
          ? detail.identityTags
          : [],
      bio: p.bio || detail.bio || '',
      customKinship: p.customKinship || detail.customKinship || '',
      side: p.side || '',
      familyTag: p.familyTag || '',
      avatar: p.avatar || detail.avatar || ''
    };
  });
  const byId = new Map(people.map((p) => [p.id, p]));
  for (const p of tree.treePlaceholders || []) {
    const child = byId.get(p.child);
    const name = p.gender
      ? (child ? child.name + '的' : '') + (p.gender === 'male' ? '父亲' : '母亲') + '（待补）'
      : '未知父母';
    byId.set(p.id, { ...p, name, initial: '待', nodeCount: 0, permission: 'none' });
  }
  const allEdges = (tree.edges || []).filter((e) => byId.has(e.source) && byId.has(e.target));
  const fullNeighbors = new Map([...byId.keys()].map((id) => [id, []]));
  for (const e of allEdges) {
    const parent = e.type === 'parent';
    fullNeighbors.get(e.source).push({ id: e.target, step: parent ? 1 : 0, edge: e });
    fullNeighbors.get(e.target).push({ id: e.source, step: parent ? -1 : 0, edge: e });
  }

  const selfNode = people.find((p) => p.isSelf);
  const focusId = options.focusId && byId.has(options.focusId) ? options.focusId : selfNode ? selfNode.id : '';

  // Core immediate circle around focusId: focus + direct parents + spouses + children
  const coreIds = new Set();
  if (focusId && fullNeighbors.has(focusId)) {
    coreIds.add(focusId);
    for (const n of fullNeighbors.get(focusId)) coreIds.add(n.id);
  }

  const connectedIds = [...byId.keys()].filter((id) => fullNeighbors.get(id).length > 0);
  const useFocusFilter = !!(options.focusOnly && focusId && coreIds.size > 0 && connectedIds.length > coreIds.size);
  let visibleSet;
  if (useFocusFilter) {
    visibleSet = new Set(coreIds);
    const expanded = Array.isArray(options.expandedIds) ? options.expandedIds : [];
    for (const eid of expanded) {
      if (!fullNeighbors.has(eid)) continue;
      visibleSet.add(eid);
      for (const n of fullNeighbors.get(eid)) {
        visibleSet.add(n.id);
        // If revealing a person's parent/child, also include their direct spouse so couple unions stay intact
        if (n.step !== 0) {
          for (const sn of fullNeighbors.get(n.id) || []) {
            if (sn.step === 0) visibleSet.add(sn.id);
          }
        }
      }
    }
  } else {
    visibleSet = new Set(byId.keys());
  }
  const hiddenBranchCount = useFocusFilter
    ? connectedIds.filter((id) => !visibleSet.has(id) && !(byId.get(id) && byId.get(id).placeholder)).length
    : 0;

  const edges = allEdges.filter((e) => visibleSet.has(e.source) && visibleSet.has(e.target));
  const neighbors = new Map([...byId.keys()].map((id) => [id, []]));
  for (const e of edges) {
    const parent = e.type === 'parent';
    neighbors.get(e.source).push({ id: e.target, step: parent ? 1 : 0, edge: e });
    neighbors.get(e.target).push({ id: e.source, step: parent ? -1 : 0, edge: e });
  }

  // Only connected visible people participate in generational layout (unlinked people stay in unlinked list).
  const activePeople = [...byId.values()].filter((p) => visibleSet.has(p.id) && neighbors.get(p.id).length > 0);

  // Step 1: Weighted BFS Generation Alignment & Conflict Detection
  const gen = computeGenerations(activePeople, edges);
  const { levels, compOf, compCount } = gen;

  // Step 2: Union Node Model
  const model = buildUnionModel(activePeople, edges, levels);
  const { unions, childToUnions } = model;

  const personParentUnions = new Map(activePeople.map((p) => [p.id, []]));
  for (const u of unions) {
    for (const pid of u.parents) {
      if (personParentUnions.has(pid)) personParentUnions.get(pid).push(u);
    }
  }

  let maxLevel = 0;
  for (const l of levels.values()) if (l > maxLevel) maxLevel = l;

  const spouseAdj = new Map(activePeople.map((p) => [p.id, new Set()]));
  for (const u of unions) {
    if (u.parents.length === 2) {
      spouseAdj.get(u.parents[0]).add(u.parents[1]);
      spouseAdj.get(u.parents[1]).add(u.parents[0]);
    }
  }

  // Step 3 & 4: Improved Sugiyama Layer Ordering (couple flip + transpose + deterministic multi-start) + PAVA Relaxation
  const compLayouts = [];
  let totalFlips = 0;

  for (let cId = 0; cId < compCount; cId++) {
    const compPeople = activePeople.filter((p) => compOf.get(p.id) === cId);
    if (!compPeople.length) continue;
    let cMaxL = 0;
    for (const p of compPeople) cMaxL = Math.max(cMaxL, levels.get(p.id));

    const layers = Array.from({ length: cMaxL + 1 }, () => []);
    const visited = new Set();

    for (const p of compPeople) {
      if (visited.has(p.id)) continue;
      const chainNodes = [];
      const q = [p.id];
      visited.add(p.id);
      while (q.length) {
        const cur = q.shift();
        chainNodes.push(cur);
        for (const nb of spouseAdj.get(cur)) {
          if (!visited.has(nb) && levels.get(nb) === levels.get(p.id)) {
            visited.add(nb);
            q.push(nb);
          }
        }
      }
      // Linearize multi-marriage chains so shared spouses sit in the middle.
      let ordered = chainNodes;
      if (chainNodes.length >= 3) {
        const subDeg = (nid) => [...spouseAdj.get(nid)].filter((x) => chainNodes.includes(x)).length;
        const start = chainNodes.find((nid) => subDeg(nid) === 1) || chainNodes[0];
        ordered = [];
        const seenC = new Set();
        const dfsChain = (u) => {
          seenC.add(u);
          ordered.push(u);
          const nbs = [...spouseAdj.get(u)].filter((x) => chainNodes.includes(x) && !seenC.has(x));
          nbs.sort((a, b) => subDeg(a) - subDeg(b));
          for (const x of nbs) dfsChain(x);
        };
        dfsChain(start);
      }

      const block = {
        id: 'B:' + ordered.join('|'),
        level: levels.get(p.id),
        members: ordered,
        initialMembers: [...ordered],
        flipped: false
      };
      layers[block.level].push(block);
    }

    const getSlots = () => {
      const pSlot = new Map();
      for (let L = 0; L <= cMaxL; L++) {
        let cursor = 0;
        const raw = [];
        for (const b of layers[L]) {
          for (const pid of b.members) raw.push([pid, cursor++]);
          cursor += 0.5;
        }
        const maxC = raw.length ? raw[raw.length - 1][1] : 0;
        const mid = maxC / 2;
        for (const [pid, v] of raw) pSlot.set(pid, v - mid);
      }
      const uSlot = new Map();
      for (const u of unions) {
        if (compOf.get(u.parents[0]) !== cId) continue;
        const sum = u.parents.reduce((s, pid) => s + (pSlot.has(pid) ? pSlot.get(pid) : 0), 0);
        uSlot.set(u.id, sum / u.parents.length);
      }
      return { pSlot, uSlot };
    };

    const measureBetween = (L, slots) => {
      if (L < 0 || L >= cMaxL) return { cross: 0, span: 0 };
      const segs = [];
      for (const u of unions) {
        if (u.level !== L || compOf.get(u.parents[0]) !== cId) continue;
        const ux = slots.uSlot.get(u.id);
        for (const ch of u.children) {
          const cx = slots.pSlot.get(ch.id);
          if (ux !== undefined && cx !== undefined) segs.push([ux, cx]);
        }
      }
      let cross = 0;
      let span = 0;
      for (let i = 0; i < segs.length; i++) {
        span += Math.abs(segs[i][0] - segs[i][1]);
        for (let j = i + 1; j < segs.length; j++) {
          const du = segs[i][0] - segs[j][0];
          const dc = segs[i][1] - segs[j][1];
          if ((du < -1e-6 && dc > 1e-6) || (du > 1e-6 && dc < -1e-6)) cross++;
        }
      }
      return { cross, span };
    };

    const siblingSplitsAtLayer = (L) => {
      if (L <= 0) return 0;
      const blockIdx = new Map();
      layers[L].forEach((b, idx) => {
        for (const pid of b.members) blockIdx.set(pid, idx);
      });
      let splits = 0;
      for (const u of unions) {
        if (u.level !== L - 1 || compOf.get(u.parents[0]) !== cId || u.children.length < 2) continue;
        const idxs = [...new Set(u.children.map((ch) => blockIdx.get(ch.id)).filter((x) => x !== undefined))];
        if (idxs.length >= 2) {
          const minI = Math.min(...idxs);
          const maxI = Math.max(...idxs);
          splits += maxI - minI + 1 - idxs.length;
        }
      }
      return splits;
    };

    const hasPartnerSides =
      compPeople.some((p) => p.side === 'left') && compPeople.some((p) => p.side === 'right');
    const sideRank = (pid) => {
      const p = byId.get(pid);
      if (!p || !p.side) return 0;
      if (p.side === 'left') return -1;
      if (p.side === 'right') return 1;
      return 0;
    };
    const sideInversionsAtLayer = (L) => {
      if (!hasPartnerSides) return 0;
      const seq = [];
      for (const b of layers[L]) {
        for (const pid of b.members) seq.push(sideRank(pid));
      }
      let inv = 0;
      for (let i = 0; i < seq.length; i++) {
        for (let j = i + 1; j < seq.length; j++) {
          if (seq[i] > seq[j]) inv++;
        }
      }
      return inv;
    };

    const layerCost = (L, mode = 'both') => {
      const slots = getSlots();
      const up = mode === 'up' ? { cross: 0, span: 0 } : measureBetween(L - 1, slots);
      const dn = mode === 'down' ? { cross: 0, span: 0 } : measureBetween(L, slots);
      const splits = mode === 'up' ? 0 : siblingSplitsAtLayer(L);
      const sidePenalty = sideInversionsAtLayer(L) * 600;
      return (up.cross + dn.cross) * 10000 + sidePenalty + splits * 200 + (up.span + dn.span);
    };

    const totalComponentCost = () => {
      const slots = getSlots();
      let cross = 0,
        span = 0,
        splits = 0,
        sideInv = 0;
      for (let L = 0; L < cMaxL; L++) {
        const m = measureBetween(L, slots);
        cross += m.cross;
        span += m.span;
        splits += siblingSplitsAtLayer(L + 1);
      }
      for (let L = 0; L <= cMaxL; L++) sideInv += sideInversionsAtLayer(L);
      return { cross, span, splits, score: cross * 10000 + sideInv * 600 + splits * 200 + span };
    };

    const blockParentAnchors = (b, uSlot) => {
      const vals = [];
      for (const pid of b.members) {
        for (const item of childToUnions.get(pid) || []) {
          if (uSlot.has(item.union.id)) vals.push(uSlot.get(item.union.id));
        }
      }
      return vals;
    };

    const blockChildAnchors = (b, pSlot) => {
      const vals = [];
      const seenU = new Set();
      for (const pid of b.members) {
        for (const u of personParentUnions.get(pid) || []) {
          if (seenU.has(u.id)) continue;
          seenU.add(u.id);
          for (const ch of u.children) {
            if (pSlot.has(ch.id)) vals.push(pSlot.get(ch.id));
          }
        }
      }
      return vals;
    };

    const orientBlock = (L, block, mode) => {
      if (block.members.length < 2) return;
      const c1 = layerCost(L, mode);
      block.members.reverse();
      const c2 = layerCost(L, mode);
      if (c2 < c1 - 1e-6) block.flipped = !block.flipped;
      else block.members.reverse();
    };

    const transposeLayer = (L, mode) => {
      const row = layers[L];
      if (row.length < 1) return;
      let improved = true;
      let guard = 0;
      while (improved && guard++ < 12) {
        improved = false;
        for (const b of row) {
          if (b.members.length >= 2) {
            const before = layerCost(L, mode);
            b.members.reverse();
            const after = layerCost(L, mode);
            if (after < before - 1e-6) {
              b.flipped = !b.flipped;
              improved = true;
            } else {
              b.members.reverse();
            }
          }
        }
        for (let i = 0; i < row.length - 1; i++) {
          const bA = row[i],
            bB = row[i + 1];
          const origA = [...bA.members],
            origB = [...bB.members];
          const origFlipA = bA.flipped,
            origFlipB = bB.flipped;
          let bestCost = layerCost(L, mode);
          let bestState = null;

          const flipOptsA = bA.members.length >= 2 ? [false, true] : [false];
          const flipOptsB = bB.members.length >= 2 ? [false, true] : [false];

          for (const swapped of [false, true]) {
            for (const fA of flipOptsA) {
              for (const fB of flipOptsB) {
                if (!swapped && !fA && !fB) continue;
                bA.members = fA ? [...origA].reverse() : [...origA];
                bB.members = fB ? [...origB].reverse() : [...origB];
                row[i] = swapped ? bB : bA;
                row[i + 1] = swapped ? bA : bB;
                const cost = layerCost(L, mode);
                if (cost < bestCost - 1e-6) {
                  bestCost = cost;
                  bestState = { swapped, fA, fB };
                }
              }
            }
          }
          if (bestState) {
            bA.members = bestState.fA ? [...origA].reverse() : [...origA];
            bB.members = bestState.fB ? [...origB].reverse() : [...origB];
            bA.flipped = bestState.fA ? !origFlipA : origFlipA;
            bB.flipped = bestState.fB ? !origFlipB : origFlipB;
            row[i] = bestState.swapped ? bB : bA;
            row[i + 1] = bestState.swapped ? bA : bB;
            improved = true;
          } else {
            bA.members = origA;
            bB.members = origB;
            row[i] = bA;
            row[i + 1] = bB;
          }
        }
      }
    };

    const runSweeps = () => {
      for (let iter = 0; iter < 5; iter++) {
        for (let L = 0; L <= cMaxL; L++) {
          const { pSlot, uSlot } = getSlots();
          const keyed = layers[L].map((b, idx) => {
            const pA = blockParentAnchors(b, uSlot);
            const cA = blockChildAnchors(b, pSlot);
            const bary = pA.length ? avg(pA) : cA.length ? avg(cA) : idx;
            return { b, bary, idx };
          });
          keyed.sort((x, y) => (Math.abs(x.bary - y.bary) > 1e-6 ? x.bary - y.bary : x.idx - y.idx));
          layers[L] = keyed.map((x) => x.b);
          for (const b of layers[L]) orientBlock(L, b, L > 0 ? 'down' : 'both');
          transposeLayer(L, L > 0 ? 'down' : 'both');
        }
        for (let L = cMaxL; L >= 0; L--) {
          const { pSlot, uSlot } = getSlots();
          const keyed = layers[L].map((b, idx) => {
            const cA = blockChildAnchors(b, pSlot);
            const pA = blockParentAnchors(b, uSlot);
            const bary = cA.length ? avg(cA) : pA.length ? avg(pA) : idx;
            return { b, bary, idx };
          });
          keyed.sort((x, y) => (Math.abs(x.bary - y.bary) > 1e-6 ? x.bary - y.bary : x.idx - y.idx));
          layers[L] = keyed.map((x) => x.b);
          for (const b of layers[L]) orientBlock(L, b, L < cMaxL ? 'up' : 'both');
          transposeLayer(L, L < cMaxL ? 'up' : 'both');
        }
      }
      for (let L = 0; L <= cMaxL; L++) transposeLayer(L, 'both');
    };

    const snapshotLayers = () =>
      layers.map((row) => row.map((b) => ({ b, members: [...b.members], flipped: b.flipped })));
    const restoreLayers = (snap) => {
      for (let L = 0; L <= cMaxL; L++) {
        layers[L] = snap[L].map((item) => {
          item.b.members = [...item.members];
          item.b.flipped = item.flipped;
          return item.b;
        });
      }
    };

    const baseSnap = snapshotLayers();
    runSweeps();
    let bestSnap = snapshotLayers();
    let bestScore = totalComponentCost();

    if (compPeople.length <= 80 && cMaxL > 0) {
      const candidates = [];
      for (let L = 0; L <= cMaxL; L++) {
        if (layers[L].length >= 2) {
          candidates.push({ type: 'reverse', L });
          for (let i = 0; i < layers[L].length - 1; i++) candidates.push({ type: 'swap', L, i });
        }
      }
      for (let seed = 1; seed <= 8; seed++) candidates.push({ type: 'seed', seed });

      for (const cand of candidates) {
        restoreLayers(baseSnap);
        if (cand.type === 'reverse') {
          layers[cand.L].reverse();
        } else if (cand.type === 'swap') {
          const row = layers[cand.L];
          [row[cand.i], row[cand.i + 1]] = [row[cand.i + 1], row[cand.i]];
        } else if (cand.type === 'seed') {
          let s = cand.seed * 9301 + 49297;
          const rand = () => {
            s = (s * 9301 + 49297) % 233280;
            return s / 233280;
          };
          for (let L = 0; L <= cMaxL; L++) {
            const row = layers[L];
            for (let i = row.length - 1; i > 0; i--) {
              const j = Math.floor(rand() * (i + 1));
              [row[i], row[j]] = [row[j], row[i]];
            }
            for (const b of row) {
              if (b.members.length >= 2 && rand() > 0.5) b.members.reverse();
            }
          }
        }
        runSweeps();
        const cur = totalComponentCost();
        if (cur.score < bestScore.score - 1e-6) {
          bestScore = cur;
          bestSnap = snapshotLayers();
        }
      }
      restoreLayers(bestSnap);
    }

    for (let L = 0; L <= cMaxL; L++) {
      for (const b of layers[L]) {
        if (b.members.length >= 2 && b.members[0] !== b.initialMembers[0]) totalFlips++;
      }
    }

    // Step 5: Exact Bidirectional PAVA Coordinate Relaxation
    const posX = new Map();
    const unionX = new Map();

    const updateUnionX = () => {
      for (const u of unions) {
        if (compOf.get(u.parents[0]) !== cId) continue;
        unionX.set(u.id, avg(u.parents.map((pid) => (posX.has(pid) ? posX.get(pid) : 0))));
      }
    };

    const sharesParentUnion = (b1, b2) => {
      const u1 = new Set();
      for (const pid of b1.members) for (const it of childToUnions.get(pid) || []) u1.add(it.union.id);
      for (const pid of b2.members) for (const it of childToUnions.get(pid) || []) if (u1.has(it.union.id)) return true;
      return false;
    };

    const projectLayerPAVA = (L, targets, weights) => {
      const row = layers[L];
      const m = row.length;
      if (!m) return;
      const widths = row.map((b) => (b.members.length - 1) * COUPLE_GAP);
      const S = [0];
      for (let i = 1; i < m; i++) {
        const gap = sharesParentUnion(row[i - 1], row[i]) ? SIBLING_GAP : FAMILY_GAP;
        S[i] = S[i - 1] + widths[i - 1] + gap;
      }
      const y = row.map((b, i) => targets[i] - widths[i] / 2 - S[i]);
      const stack = [];
      for (let i = 0; i < m; i++) {
        let cur = { start: i, end: i, sumWY: weights[i] * y[i], sumW: weights[i] };
        while (stack.length) {
          const prev = stack[stack.length - 1];
          if (prev.sumWY / prev.sumW <= cur.sumWY / cur.sumW) break;
          stack.pop();
          cur = {
            start: prev.start,
            end: cur.end,
            sumWY: prev.sumWY + cur.sumWY,
            sumW: prev.sumW + cur.sumW
          };
        }
        stack.push(cur);
      }
      for (const grp of stack) {
        const z = grp.sumWY / grp.sumW;
        for (let i = grp.start; i <= grp.end; i++) {
          const leftX = z + S[i];
          row[i].members.forEach((pid, offset) => {
            posX.set(pid, leftX + offset * COUPLE_GAP);
          });
        }
      }
      updateUnionX();
    };

    for (let L = 0; L <= cMaxL; L++) {
      projectLayerPAVA(
        L,
        layers[L].map((_, i) => i * FAMILY_GAP),
        layers[L].map(() => 1)
      );
    }

    for (let pass = 0; pass < 16; pass++) {
      // Bottom-Up: center parents over their children
      for (let L = cMaxL; L >= 0; L--) {
        const row = layers[L];
        const targets = [];
        const weights = [];
        for (const b of row) {
          const curCenter = (posX.get(b.members[0]) + posX.get(b.members[b.members.length - 1])) / 2;
          const childTargets = [];
          const seenU = new Set();
          b.members.forEach((pid) => {
            for (const u of personParentUnions.get(pid) || []) {
              if (seenU.has(u.id) || !u.children.length) continue;
              seenU.add(u.id);
              const cMean = avg(u.children.map((ch) => posX.get(ch.id)));
              const uOffsets = u.parents.map((x) => b.members.indexOf(x)).filter((x) => x >= 0);
              const uLocalCenter = avg(uOffsets) * COUPLE_GAP;
              const bLocalCenter = ((b.members.length - 1) * COUPLE_GAP) / 2;
              childTargets.push(cMean + (bLocalCenter - uLocalCenter));
            }
          });
          const parentTargets = [];
          b.members.forEach((pid, idx) => {
            const pUs = childToUnions.get(pid) || [];
            if (pUs.length) {
              const pMean = avg(pUs.map((it) => unionX.get(it.union.id)));
              const bLocalCenter = ((b.members.length - 1) * COUPLE_GAP) / 2;
              parentTargets.push(pMean + (bLocalCenter - idx * COUPLE_GAP));
            }
          });
          if (childTargets.length && parentTargets.length) {
            targets.push(avg(childTargets) * 0.65 + avg(parentTargets) * 0.35);
            weights.push(b.members.length + 1);
          } else if (childTargets.length) {
            targets.push(avg(childTargets));
            weights.push(b.members.length + 1);
          } else if (parentTargets.length) {
            targets.push(avg(parentTargets));
            weights.push(b.members.length);
          } else {
            targets.push(curCenter);
            weights.push(0.5);
          }
        }
        projectLayerPAVA(L, targets, weights);
      }

      // Top-Down: center children under their parents
      for (let L = 0; L <= cMaxL; L++) {
        const row = layers[L];
        const targets = [];
        const weights = [];
        for (const b of row) {
          const curCenter = (posX.get(b.members[0]) + posX.get(b.members[b.members.length - 1])) / 2;
          const parentTargets = [];
          b.members.forEach((pid, idx) => {
            const pUs = childToUnions.get(pid) || [];
            if (pUs.length) {
              const pMean = avg(pUs.map((it) => unionX.get(it.union.id)));
              const bLocalCenter = ((b.members.length - 1) * COUPLE_GAP) / 2;
              parentTargets.push(pMean + (bLocalCenter - idx * COUPLE_GAP));
            }
          });
          const childTargets = [];
          const seenU = new Set();
          for (const pid of b.members) {
            for (const u of personParentUnions.get(pid) || []) {
              if (seenU.has(u.id) || !u.children.length) continue;
              seenU.add(u.id);
              const cMean = avg(u.children.map((ch) => posX.get(ch.id)));
              const uOffsets = u.parents.map((x) => b.members.indexOf(x)).filter((x) => x >= 0);
              const uLocalCenter = avg(uOffsets) * COUPLE_GAP;
              const bLocalCenter = ((b.members.length - 1) * COUPLE_GAP) / 2;
              childTargets.push(cMean + (bLocalCenter - uLocalCenter));
            }
          }
          if (parentTargets.length && childTargets.length) {
            targets.push(avg(parentTargets) * 0.65 + avg(childTargets) * 0.35);
            weights.push(b.members.length + 1);
          } else if (parentTargets.length) {
            targets.push(avg(parentTargets));
            weights.push(b.members.length + 1);
          } else if (childTargets.length) {
            targets.push(avg(childTargets));
            weights.push(b.members.length);
          } else {
            targets.push(curCenter);
            weights.push(0.5);
          }
        }
        projectLayerPAVA(L, targets, weights);
      }
    }

    const xs = compPeople.map((p) => posX.get(p.id));
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    compLayouts.push({ cId, people: compPeople, layers, posX, minX, maxX, cMaxL });
  }

  // Place connected components side-by-side and center within minimum canvas width.
  const finalX = new Map();
  const finalY = new Map();
  let cursorX = PAD_X;
  for (const cl of compLayouts) {
    const shift = cursorX - cl.minX;
    for (const p of cl.people) {
      finalX.set(p.id, roundHalf(cl.posX.get(p.id) + shift));
      finalY.set(p.id, PAD_Y + levels.get(p.id) * LEVEL_H);
    }
    cursorX = cl.maxX + shift + COMP_GAP;
  }

  const rawWidth = compLayouts.length ? cursorX - COMP_GAP + NODE_W / 2 + PAD_RIGHT : 340;
  const width = Math.max(340, Math.ceil(rawWidth));
  if (compLayouts.length && rawWidth < width) {
    const extra = roundHalf((width - rawWidth) / 2);
    for (const [pid, vx] of finalX.entries()) finalX.set(pid, roundHalf(vx + extra));
  }
  const height = activePeople.length ? Math.max(180, PAD_Y + maxLevel * LEVEL_H + NODE_H / 2 + PAD_Y) : 140;

  // Build ordered generation groups & positioned nodes
  const groupsMap = new Map();
  const nodes = [];
  for (const cl of compLayouts) {
    for (let L = 0; L <= cl.cMaxL; L++) {
      if (!cl.layers[L].length) continue;
      if (!groupsMap.has(L)) groupsMap.set(L, { level: L, people: [] });
      for (const b of cl.layers[L]) {
        for (const pid of b.members) {
          const p = byId.get(pid);
          p.x = finalX.get(pid);
          p.y = finalY.get(pid);
          p.level = L;
          groupsMap.get(L).people.push(p);
          nodes.push(p);
        }
      }
    }
  }
  const compactGroups = [...groupsMap.values()].sort((a, b) => a.level - b.level);
  const focusLevel = focusId && levels.has(focusId) ? levels.get(focusId) : null;

  for (const g of compactGroups) {
    g.label = '第 ' + (g.level + 1) + ' 代';
    g.relativeLabel = relativeGenerationLabel(g.level, focusLevel);
  }

  const guides = compactGroups.map((g) => ({
    level: g.level,
    y: PAD_Y + g.level * LEVEL_H,
    label: g.label,
    relativeLabel: g.relativeLabel
  }));

  // Partner bilateral wing geometry (if partner-linked tree with left/center/right sides)
  const leftNodes = nodes.filter((n) => n.side === 'left');
  const rightNodes = nodes.filter((n) => n.side === 'right');
  const centerNodes = nodes.filter((n) => n.side === 'center');
  let partnerAxis = null;
  if (leftNodes.length && rightNodes.length) {
    const axisX = centerNodes.length
      ? roundHalf(avg(centerNodes.map((n) => n.x)))
      : roundHalf((Math.max(...leftNodes.map((n) => n.x)) + Math.min(...rightNodes.map((n) => n.x))) / 2);
    partnerAxis = {
      hasSplit: true,
      axisX,
      leftName: (family.familyA && family.familyA.name) || leftNodes[0].familyTag || '一方家庭',
      rightName: (family.familyB && family.familyB.name) || rightNodes[0].familyTag || '伴侣家庭'
    };
  }

  // Position Union nodes
  const positionedUnions = unions.map((u) => {
    const ux = roundHalf(u.parents.reduce((s, pid) => s + finalX.get(pid), 0) / u.parents.length);
    const uy =
      u.parents.length >= 2
        ? finalY.get(u.parents[0])
        : finalY.get(u.parents[0]) + NODE_H / 2 + 8;
    const isFocusUnion =
      !!focusId &&
      (u.parents.includes(focusId) ||
        (u.children.some((c) => c.id === focusId) && u.parents.some((pid) => coreIds.has(pid))));
    return { ...u, x: ux, y: uy, isFocusUnion };
  });

  // Step 6: Orthogonal Bus Tracks with Semantic Focus Highlighting (no rainbow collision)
  const lines = [];
  const labels = [];
  const parentRoutes = [];
  let maxTrackCount = 0;

  const pushSegment = (x1, y1, x2, y2, opts = {}) => {
    const kind = opts.kind || 'birth';
    const track = opts.track || 0;
    const isFocusLine = !!opts.isFocusLine;
    const isHoriz = Math.abs(x2 - x1) >= Math.abs(y2 - y1);
    const thickness = isFocusLine ? 2.2 : 1.5;
    const left = Math.min(x1, x2);
    const top = Math.min(y1, y2);
    const segW = isHoriz ? Math.max(thickness, Math.abs(x2 - x1)) : thickness;
    const segH = isHoriz ? thickness : Math.max(thickness, Math.abs(y2 - y1));
    const dashed = kind === 'adoptive' || kind === 'step';
    const dotted = kind === 'step';
    const color =
      opts.color ||
      (kind === 'spouse'
        ? isFocusLine
          ? THEME.tree.lineSpouseFocus
          : THEME.tree.lineSpouse
        : isFocusLine
          ? THEME.tree.lineFocus
          : THEME.tree.lineDefault);
    lines.push({
      id: lines.length,
      x1,
      y1,
      x2,
      y2,
      kind,
      track,
      color,
      isFocusLine,
      thickness,
      orientation: isHoriz ? 'h' : 'v',
      styleType: dotted ? 'dotted' : dashed ? 'dashed' : 'solid',
      dashed,
      dotted,
      left: isHoriz ? left : left - thickness / 2,
      top: isHoriz ? top - thickness / 2 : top,
      width: segW,
      height: segH
    });
  };

  // Spouse horizontal bars & labels
  for (const u of positionedUnions) {
    if (u.parents.length !== 2 || !u.isMarried) continue;
    const [aId, bId] = u.parents;
    const a = byId.get(aId);
    const b = byId.get(bId);
    const leftX = Math.min(a.x, b.x) + NODE_W / 2;
    const rightX = Math.max(a.x, b.x) - NODE_W / 2;
    const isConflict = gen.conflictEdgeIds.has(u.edgeId);
    const isEx = !!(u.marriageLabel && u.marriageLabel.includes('前'));
    const isFocusSpouse = !!focusId && (aId === focusId || bId === focusId);
    const spouseColor = isConflict
      ? THEME.danger
      : isFocusSpouse
        ? THEME.tree.lineSpouseFocus
        : THEME.tree.lineSpouse;
    if (rightX > leftX) {
      pushSegment(leftX, a.y, rightX, a.y, {
        kind: isEx ? 'adoptive' : 'spouse',
        color: spouseColor,
        isFocusLine: isFocusSpouse
      });
    } else {
      pushSegment(a.x, a.y, b.x, b.y, {
        kind: isEx ? 'adoptive' : 'spouse',
        color: spouseColor,
        isFocusLine: isFocusSpouse
      });
    }
    labels.push({
      id: u.edgeId || u.id,
      text: u.marriageLabel || '夫妻',
      x: u.x,
      y: u.y - 16,
      kind: 'spouse',
      isException: isEx
    });
  }

  // Parent -> Child orthogonal bus routing per generation corridor
  for (let L = 0; L < maxLevel; L++) {
    const layerUnions = positionedUnions.filter((u) => u.level === L && u.children.length > 0);
    if (!layerUnions.length) continue;

    const busItems = layerUnions.map((u) => {
      const cXs = u.children.map((ch) => finalX.get(ch.id));
      const allX = [u.x, ...cXs];
      const minX = Math.min(...allX);
      const maxX = Math.max(...allX);
      return { u, minX, maxX, span: maxX - minX, track: 0 };
    });

    const sorted = [...busItems].sort((a, b) => a.minX - b.minX || a.span - b.span);
    const trackEnds = [];
    const TRACK_PAD = 14;
    for (const item of sorted) {
      if (item.span < 2) {
        item.track = 0;
        continue;
      }
      let assigned = -1;
      for (let t = 0; t < trackEnds.length; t++) {
        if (trackEnds[t] + TRACK_PAD < item.minX) {
          assigned = t;
          trackEnds[t] = item.maxX;
          break;
        }
      }
      if (assigned === -1) {
        assigned = trackEnds.length;
        trackEnds.push(item.maxX);
      }
      item.track = assigned;
    }

    const numTracks = Math.max(1, trackEnds.length);
    if (numTracks > maxTrackCount) maxTrackCount = numTracks;

    const corridorTop = PAD_Y + L * LEVEL_H + NODE_H / 2 + 16;
    const corridorBot = PAD_Y + (L + 1) * LEVEL_H - NODE_H / 2 - 22;
    const corridorH = Math.max(0, corridorBot - corridorTop);

    for (const item of busItems) {
      const busY = roundHalf(
        numTracks === 1
          ? (corridorTop + corridorBot) / 2
          : corridorTop + (item.track / (numTracks - 1)) * corridorH
      );
      const isUnionFocus = item.u.isFocusUnion;
      const baseColor = isUnionFocus ? THEME.tree.lineFocus : THEME.tree.lineDefault;

      // Draw one clean stem down from union node to busY (using dominant kind of union's children)
      const dominantKind = item.u.children.every((c) => c.kind === 'adoptive')
        ? 'adoptive'
        : item.u.children.every((c) => c.kind === 'step')
          ? 'step'
          : 'birth';
      const stemStartY = item.u.parents.length >= 2 ? item.u.y + 5 : finalY.get(item.u.parents[0]) + NODE_H / 2;
      if (busY > stemStartY) {
        pushSegment(item.u.x, stemStartY, item.u.x, busY, {
          kind: dominantKind,
          track: item.track,
          color: baseColor,
          isFocusLine: isUnionFocus
        });
      }

      // Draw one shared horizontal bus bar per union span
      if (item.span >= 2) {
        pushSegment(item.minX, busY, item.maxX, busY, {
          kind: dominantKind,
          track: item.track,
          color: THEME.tree.lineDefault,
          isFocusLine: false
        });
        // Highlight only the focus branch sub-segment along the bus bar
        if (isUnionFocus) {
          const focusChildXs = item.u.children
            .filter((ch) => ch.id === focusId || item.u.parents.includes(focusId))
            .map((ch) => finalX.get(ch.id));
          if (focusChildXs.length) {
            const fMin = Math.min(item.u.x, ...focusChildXs);
            const fMax = Math.max(item.u.x, ...focusChildXs);
            if (fMax - fMin >= 1) {
              pushSegment(fMin, busY, fMax, busY, {
                kind: dominantKind,
                track: item.track,
                color: THEME.tree.lineFocus,
                isFocusLine: true
              });
            }
          }
        }
      }

      for (const ch of item.u.children) {
        const cx = finalX.get(ch.id);
        const cy = finalY.get(ch.id) - NODE_H / 2;
        const isChildFocus = !!focusId && (ch.id === focusId || item.u.parents.includes(focusId));
        const childColor = isChildFocus ? THEME.tree.lineFocus : THEME.tree.lineDefault;
        pushSegment(cx, busY, cx, cy, {
          kind: ch.kind,
          track: item.track,
          color: childColor,
          isFocusLine: isChildFocus
        });
        parentRoutes.push({
          id: item.u.id + '->' + ch.id,
          unionId: item.u.id,
          parentIds: item.u.parents,
          childId: ch.id,
          kind: ch.kind,
          ux: item.u.x,
          uy: stemStartY,
          busY,
          cx,
          cy,
          track: item.track,
          color: childColor,
          isFocusLine: isChildFocus,
          level: L
        });
      }
    }
  }

  // Child edge relation labels (full metadata kept in labels[], visual canvas only renders exceptionLabels[])
  for (const child of nodes) {
    const parentLinks = neighbors.get(child.id).filter((n) => n.step === -1);
    if (!parentLinks.length) continue;
    const parents = parentLinks.map((n) => byId.get(n.id));
    const childRole = { male: '儿子', female: '女儿' }[child.gender] || '子女';
    let relation = childRole;
    if (parents.length === 1 && parents[0].gender && child.gender) {
      relation = (parents[0].gender === 'female' ? '母' : '父') + (child.gender === 'female' ? '女' : '子');
    }
    const allAdoptive = parentLinks.every((n) => n.edge.kind === 'adoptive');
    const allStep = parentLinks.every((n) => n.edge.kind === 'step');
    const hasNonBirth = parentLinks.some((n) => n.edge.kind === 'adoptive' || n.edge.kind === 'step');
    if (allAdoptive) relation = { male: '养子', female: '养女' }[child.gender] || '收养';
    else if (allStep) relation = { male: '继子', female: '继女' }[child.gender] || '继亲';
    else if (hasNonBirth) {
      const note = parentLinks.some((n) => n.edge.kind === 'adoptive') ? '收养' : '继亲';
      relation = relation + '·' + note;
    }
    labels.push({
      id: 'child-' + child.id,
      text: relation,
      x: child.x,
      y: child.y - NODE_H / 2 - 12,
      kind: allAdoptive ? 'adoptive' : allStep ? 'step' : 'birth',
      isException: allAdoptive || allStep || hasNonBirth
    });
  }
  const exceptionLabels = labels.filter((l) => l.isException);

  // Dynamic Blood / Affinal Classification & Rich Chinese Kinship Engine
  function birthWalk(startId, direction) {
    const visited = new Set();
    const queue = [startId];
    for (let i = 0; i < queue.length; i++) {
      for (const n of fullNeighbors.get(queue[i]) || []) {
        if (n.step === direction && isBirthEdge(n.edge) && !visited.has(n.id)) {
          visited.add(n.id);
          queue.push(n.id);
        }
      }
    }
    return visited;
  }

  function kinshipCategory(targetId, anchorId = focusId) {
    if (!anchorId || !byId.has(anchorId) || !byId.has(targetId)) {
      return { code: 'other', label: KIN_CATEGORIES.other };
    }
    if (targetId === anchorId) {
      return { code: 'self', label: selfNode && anchorId === selfNode.id ? '本人' : '当前对象' };
    }
    if ((fullNeighbors.get(anchorId) || []).some((n) => n.step === 0 && n.id === targetId)) {
      return { code: 'spouse', label: KIN_CATEGORIES.spouse };
    }
    const ancestors = birthWalk(anchorId, -1);
    const descendants = birthWalk(anchorId, 1);
    if (ancestors.has(targetId) || descendants.has(targetId)) {
      return { code: 'direct', label: KIN_CATEGORIES.direct };
    }
    for (const anc of ancestors) {
      const branch = birthWalk(anc, 1);
      if (branch.has(targetId)) {
        return { code: 'collateral', label: KIN_CATEGORIES.collateral };
      }
    }
    const queue = [{ id: anchorId, viaSpouse: false, viaNonBirth: false }];
    const seen = new Set([anchorId]);
    for (let i = 0; i < queue.length; i++) {
      const cur = queue[i];
      // Explore blood edges before spouse edges so blood paths win over indirect spouse paths.
      const nbs = [...(fullNeighbors.get(cur.id) || [])].sort((a, b) => (a.step === 0 ? 1 : 0) - (b.step === 0 ? 1 : 0));
      for (const n of nbs) {
        if (seen.has(n.id)) continue;
        seen.add(n.id);
        const viaSpouse = cur.viaSpouse || n.step === 0;
        const viaNonBirth = cur.viaNonBirth || (n.step !== 0 && !isBirthEdge(n.edge));
        if (n.id === targetId) {
          if (viaSpouse) return { code: 'inlaw', label: KIN_CATEGORIES.inlaw };
          if (viaNonBirth) return { code: 'other', label: '收养/继亲' };
          return { code: 'other', label: KIN_CATEGORIES.other };
        }
        queue.push({ id: n.id, viaSpouse, viaNonBirth });
      }
    }
    return { code: 'other', label: KIN_CATEGORIES.other };
  }

  function formatKinshipPath(steps, anchor, target) {
    const token = (s) => {
      if (s.dir === 'spouse') return s.gender === 'male' ? '丈夫' : s.gender === 'female' ? '妻子' : '配偶';
      const prefix = s.kind === 'adoptive' ? '养' : s.kind === 'step' ? '继' : '';
      if (s.dir === 'up') {
        return prefix + (s.gender === 'male' ? '父' : s.gender === 'female' ? '母' : '父母');
      }
      return prefix + (s.gender === 'male' ? '子' : s.gender === 'female' ? '女' : '子女');
    };
    const key = steps.map(token).join('→');
    const dict = {
      父: '父亲',
      母: '母亲',
      父母: '父母',
      养父: '养父',
      养母: '养母',
      继父: '继父',
      继母: '继母',
      子: '儿子',
      女: '女儿',
      子女: '子女',
      养子: '养子',
      养女: '养女',
      继子: '继子',
      继女: '继女',
      丈夫: '丈夫',
      妻子: '妻子',
      配偶: '配偶',
      '父→父': '爷爷',
      '父→母': '奶奶',
      '母→父': '外公',
      '母→母': '外婆',
      '父→父→父': '曾祖父',
      '父→父→母': '曾祖母',
      '母→父→父': '外曾祖父',
      '母→母→母': '外曾祖母',
      '子→子': '孙子',
      '子→女': '孙女',
      '女→子': '外孙',
      '女→女': '外孙女',
      '子→妻子': '儿媳',
      '子→配偶': '儿媳',
      '女→丈夫': '女婿',
      '女→配偶': '女婿',
      '父→子': '兄弟',
      '母→子': '兄弟',
      '父母→子': '兄弟',
      '父→女': '姐妹',
      '母→女': '姐妹',
      '父母→女': '姐妹',
      '父→子女': '兄弟姐妹',
      '母→子女': '兄弟姐妹',
      '父母→子女': '兄弟姐妹',
      '父→父→子': '叔伯',
      '父→母→子': '叔伯',
      '父→父→女': '姑妈',
      '父→母→女': '姑妈',
      '母→父→子': '舅舅',
      '母→母→子': '舅舅',
      '母→父→女': '姨妈',
      '母→母→女': '姨妈',
      '父→父→子→妻子': '婶婶/伯母',
      '父→母→子→妻子': '婶婶/伯母',
      '父→父→女→丈夫': '姑父',
      '父→母→女→丈夫': '姑父',
      '母→父→子→妻子': '舅妈',
      '母→母→子→妻子': '舅妈',
      '母→父→女→丈夫': '姨父',
      '母→母→女→丈夫': '姨父',
      '父→父→子→子': '堂兄弟',
      '父→父→子→女': '堂姐妹',
      '父→母→子→子': '堂兄弟',
      '父→母→子→女': '堂姐妹',
      '母→父→子→子': '表兄弟',
      '母→父→子→女': '表姐妹',
      '母→母→子→子': '表兄弟',
      '母→母→子→女': '表姐妹',
      '父→父→女→子': '表兄弟',
      '父→父→女→女': '表姐妹',
      '妻子→父': '岳父',
      '妻子→母': '岳母',
      '丈夫→父': '公公',
      '丈夫→母': '婆婆',
      '配偶→父': anchor.gender === 'male' ? '岳父' : anchor.gender === 'female' ? '公公' : '配偶的父亲',
      '配偶→母': anchor.gender === 'male' ? '岳母' : anchor.gender === 'female' ? '婆婆' : '配偶的母亲',
      '妻子→父→子': '大舅子/小舅子',
      '妻子→母→子': '大舅子/小舅子',
      '妻子→父→女': '大姨子/小姨子',
      '妻子→母→女': '大姨子/小姨子',
      '丈夫→父→子': '大伯/小叔',
      '丈夫→母→子': '大伯/小叔',
      '丈夫→父→女': '大姑/小姑',
      '丈夫→母→女': '大姑/小姑',
      '父→女→丈夫': '姐夫/妹夫',
      '母→女→丈夫': '姐夫/妹夫',
      '父→子→妻子': '嫂子/弟妹',
      '母→子→妻子': '嫂子/弟妹',
      '父→子→子': '侄子',
      '父→子→女': '侄女',
      '母→子→子': '侄子',
      '母→子→女': '侄女',
      '父→女→子': '外甥',
      '父→女→女': '外甥女',
      '母→女→子': '外甥',
      '母→女→女': '外甥女',
      '妻子→父→子→妻子': '舅嫂/弟媳',
      '妻子→母→子→妻子': '舅嫂/弟媳',
      '妻子→父→子→子': '内侄',
      '妻子→父→子→女': '内侄女',
      '妻子→母→母': '妻外婆',
      '妻子→父→父': '妻爷爷',
      '丈夫→父→父': '夫爷爷',
      '丈夫→父→母': '夫奶奶',
      '妻子→丈夫': '妻子前夫',
      '丈夫→妻子': '丈夫前妻'
    };
    if (dict[key]) return dict[key];
    // Generic fallbacks for unspecified genders
    if (steps.length === 2 && steps[0].dir === 'up' && steps[1].dir === 'down') return '兄弟姐妹';
    if (steps.length === 3 && steps[0].dir === 'up' && steps[1].dir === 'up' && steps[2].dir === 'down') {
      if (steps[0].gender === 'male') return target.gender === 'male' ? '叔伯' : target.gender === 'female' ? '姑妈' : '伯叔姑';
      if (steps[0].gender === 'female') return target.gender === 'male' ? '舅舅' : target.gender === 'female' ? '姨妈' : '舅姨';
    }
    if (steps.length === 3 && steps[0].dir === 'up' && steps[1].dir === 'down' && steps[2].dir === 'down') {
      if (steps[1].gender === 'male') return target.gender === 'male' ? '侄子' : target.gender === 'female' ? '侄女' : '侄辈';
      if (steps[1].gender === 'female') return target.gender === 'male' ? '外甥' : target.gender === 'female' ? '外甥女' : '外甥辈';
    }
    if (steps.length === 4 && steps[0].dir === 'up' && steps[1].dir === 'up' && steps[2].dir === 'down' && steps[3].dir === 'down') {
      return steps[0].gender === 'male' && steps[2].gender === 'male' ? '堂兄弟姐妹' : '表兄弟姐妹';
    }
    if (steps.length === 3 && steps[0].dir === 'up' && steps[1].dir === 'down' && steps[2].dir === 'spouse') {
      return '兄弟姐妹的配偶';
    }
    if (steps.length <= 3) return steps.map(token).join('的');
    return steps.length + '度亲属';
  }

  function kinship(targetId, anchorId = focusId) {
    const anchor = anchorId && byId.get(anchorId);
    if (!anchor) return '';
    if (targetId === anchor.id) return selfNode && anchor.id === selfNode.id ? '本人' : '当前对象';
    const queue = [{ id: anchor.id, steps: [] }];
    const seen = new Set([anchor.id]);
    for (let i = 0; i < queue.length; i++) {
      const current = queue[i];
      const nbs = [...(fullNeighbors.get(current.id) || [])].sort((a, b) => (a.step === 0 ? 1 : 0) - (b.step === 0 ? 1 : 0));
      for (const n of nbs) {
        if (seen.has(n.id)) continue;
        seen.add(n.id);
        const p = byId.get(n.id);
        const dir = n.step === 0 ? 'spouse' : n.step < 0 ? 'up' : 'down';
        const steps = current.steps.concat({
          dir,
          gender: p.gender || '',
          kind: (n.edge && n.edge.kind) || (dir === 'spouse' ? 'spouse' : 'birth')
        });
        if (n.id === targetId) return formatKinshipPath(steps, anchor, p);
        queue.push({ id: n.id, steps });
      }
    }
    return '';
  }

  const unlinked = people.filter((p) => !fullNeighbors.get(p.id).length);
  const kinCounts = { direct: 0, collateral: 0, spouse: 0, inlaw: 0, other: 0 };
  for (const p of nodes) {
    p.isFocus = p.id === focusId;
    p.kin = kinship(p.id);
    p.displayKin = p.isFocus
      ? p.isSelf
        ? '本人'
        : '当前视角'
      : p.customKinship || p.kin || (p.placeholder ? '待补' : '家人');
    const cat = kinshipCategory(p.id);
    p.kinCategory = cat.code;
    p.kinCategoryLabel = cat.label;
    p.isCore = coreIds.has(p.id);
    p.isConflict = gen.conflictNodeIds.has(p.id);
    p.hiddenNeighborCount = useFocusFilter
      ? (fullNeighbors.get(p.id) || []).filter((n) => {
          if (visibleSet.has(n.id)) return false;
          const nb = byId.get(n.id);
          return nb && !nb.placeholder;
        }).length
      : 0;
    p.metaSub = p.nodeCount > 0 ? p.displayKin + ' · ' + p.nodeCount + '篇' : p.displayKin;
    if (!p.isFocus && !p.placeholder && Object.prototype.hasOwnProperty.call(kinCounts, cat.code)) {
      kinCounts[cat.code]++;
    }
  }
  for (const p of unlinked) {
    p.kin = '';
    p.displayKin = p.isSelf ? '本人' : '待关联';
    p.kinCategory = p.isSelf ? 'self' : 'other';
    p.kinCategoryLabel = p.isSelf ? '本人' : '待关联';
  }

  const crossings = countExactCrossings(parentRoutes);
  const visibleUnions = positionedUnions.map((u) => ({
    id: u.id,
    x: u.x,
    y: u.y,
    isMarried: u.isMarried,
    isFocusUnion: !!u.isFocusUnion,
    hasChildren: u.children.length > 0
  }));

  return {
    algorithm: 'planA',
    width,
    height,
    nodeWidth: NODE_W,
    nodeHeight: NODE_H,
    groups: compactGroups,
    guides,
    nodes,
    unions: visibleUnions,
    lines,
    parentRoutes,
    labels,
    exceptionLabels,
    partnerAxis,
    focusLevel,
    kinship,
    kinshipCategory,
    kinCounts,
    focusId,
    coreIds,
    hiddenBranchCount,
    neighbors: fullNeighbors,
    unlinked,
    byId,
    crossings,
    trackCount: maxTrackCount,
    flips: totalFlips,
    conflicts: gen.conflicts,
    conflictEdgeIds: gen.conflictEdgeIds,
    conflictNodeIds: gen.conflictNodeIds,
    otherRelations: tree.otherRelations
  };
}

module.exports = { graph, computeGenerations, KIN_CATEGORIES, TRACK_COLORS, NODE_W, NODE_H, relativeGenerationLabel };
