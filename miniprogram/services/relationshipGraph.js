const { createTreeRules } = require('./familyTreeRules');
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

function isBirthEdge(edge) {
  return edge && edge.type === 'parent' && edge.kind !== 'adoptive' && edge.kind !== 'step';
}

function graph(family, options = {}) {
  const tree = treeCatalog(family, family.people);
  const hints = tree.treeGenderHints || {};
  const people = (family.people || []).map((p) => ({
    id: p.id,
    name: p.name,
    initial: p.name.slice(0, 1),
    gender: p.gender || hints[p.id] || '',
    birthYear: p.birthYear,
    deceased: p.deceased,
    isSelf: p.isSelf,
    side: p.side || '',
    familyTag: p.familyTag || '',
    avatar: p.avatar || (p.person && p.person.avatar) || ''
  }));
  const byId = new Map(people.map((p) => [p.id, p]));
  for (const p of tree.treePlaceholders || []) {
    const child = byId.get(p.child);
    const name = p.gender
      ? (child ? child.name + '的' : '') + (p.gender === 'male' ? '父亲' : '母亲') + '（待补）'
      : '未知父母';
    byId.set(p.id, { ...p, name, initial: '待' });
  }
  const allEdges = (tree.edges || []).filter((e) => byId.has(e.source) && byId.has(e.target));
  const fullNeighbors = new Map([...byId.keys()].map((id) => [id, []]));
  for (const e of allEdges) {
    const parent = e.type === 'parent';
    fullNeighbors.get(e.source).push({ id: e.target, step: parent ? 1 : 0, edge: e });
    fullNeighbors.get(e.target).push({ id: e.source, step: parent ? -1 : 0, edge: e });
  }

  const selfNode = people.find((p) => p.isSelf);
  const focusId = options.focusId && byId.has(options.focusId) ? options.focusId : (selfNode ? selfNode.id : '');

  // Determine core immediate circle around focusId: focus + parents + spouses + children
  const coreIds = new Set();
  if (focusId && fullNeighbors.has(focusId)) {
    coreIds.add(focusId);
    for (const n of fullNeighbors.get(focusId)) coreIds.add(n.id);
  }

  const connectedIds = [...byId.keys()].filter((id) => fullNeighbors.get(id).length > 0);
  const useFocusFilter = !!(options.focusOnly && focusId && coreIds.size > 0 && connectedIds.length > coreIds.size);
  const visibleSet = useFocusFilter ? coreIds : new Set(byId.keys());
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

  const levels = new Map();
  for (const id of byId.keys()) {
    if (!visibleSet.has(id) || levels.has(id)) continue;
    const queue = [id];
    let min = 0;
    levels.set(id, 0);
    for (let i = 0; i < queue.length; i++) {
      for (const n of neighbors.get(queue[i])) {
        if (levels.has(n.id)) continue;
        const level = levels.get(queue[i]) + n.step;
        levels.set(n.id, level);
        queue.push(n.id);
        min = Math.min(min, level);
      }
    }
    for (const key of queue) levels.set(key, levels.get(key) - min);
  }

  const groups = [];
  const positioned = new Set();
  for (const p of byId.values()) {
    if (!visibleSet.has(p.id) || !neighbors.get(p.id).length || positioned.has(p.id)) continue;
    const level = levels.get(p.id);
    const row = groups[level] || (groups[level] = { level, people: [] });
    const pair = [
      p,
      ...neighbors
        .get(p.id)
        .filter((n) => !n.step)
        .map((n) => byId.get(n.id))
    ];
    for (const n of pair) {
      if (!positioned.has(n.id)) {
        row.people.push(n);
        positioned.add(n.id);
      }
    }
  }
  const compactGroups = groups.filter(Boolean);

  const nodes = [];
  const spacing = 116;
  for (const row of compactGroups) {
    const units = [];
    for (const p of row.people) {
      const last = units[units.length - 1];
      if (last && neighbors.get(p.id).some((n) => n.step === 0 && last.includes(byId.get(n.id))))
        last.push(p);
      else units.push([p]);
    }
    const placements = units
      .map((unit, index) => {
        const anchors = [];
        unit.forEach((p, offset) => {
          const parents = neighbors.get(p.id).filter((n) => n.step === -1);
          if (parents.length)
            anchors.push(
              parents.reduce((sum, n) => sum + byId.get(n.id).x, 0) / parents.length - offset * spacing
            );
        });
        const preferred = anchors.length
          ? anchors.reduce((a, b) => a + b, 0) / anchors.length
          : index * spacing;
        return { unit, preferred };
      })
      .sort((a, b) => a.preferred - b.preferred);
    const clusters = [];
    for (const [index, placement] of placements.entries()) {
      let cluster = { start: index, end: index + 1, slots: placement.unit.length, left: placement.preferred };
      while (clusters.length) {
        const previous = clusters[clusters.length - 1];
        const gap = cluster.left - previous.left - previous.slots * spacing;
        if (gap >= 0) break;
        clusters.pop();
        cluster.left = previous.left + (gap * (cluster.end - cluster.start)) / (cluster.end - previous.start);
        cluster.slots += previous.slots;
        cluster.start = previous.start;
      }
      clusters.push(cluster);
    }
    for (const cluster of clusters) {
      let left = cluster.left;
      for (const { unit } of placements.slice(cluster.start, cluster.end)) {
        for (const p of unit) {
          p.x = left;
          p.y = row.level * 174 + 40;
          nodes.push(p);
          left += spacing;
        }
      }
    }
  }
  const minX = nodes.length ? Math.min(...nodes.map((p) => p.x)) : 0;
  const span = nodes.length ? Math.max(...nodes.map((p) => p.x)) - minX : 0;
  const width = Math.max(320, span + spacing + 24),
    height = Math.max(140, (compactGroups.length - 1) * 174 + 140);
  for (const p of nodes) p.x += (width - span) / 2 - minX;

  const lines = [],
    labels = [];
  const line = (x1, y1, x2, y2, kind = 'birth') =>
    lines.push({
      id: lines.length,
      x1,
      y1,
      x2,
      y2,
      kind,
      dashed: kind === 'adoptive' || kind === 'step',
      left: Math.min(x1, x2),
      top: Math.min(y1, y2),
      width: Math.max(1, Math.abs(x2 - x1)),
      height: Math.max(1, Math.abs(y2 - y1))
    });

  for (const e of edges.filter((e) => e.type === 'spouse')) {
    const a = byId.get(e.source),
      b = byId.get(e.target);
    line(a.x, a.y, b.x, b.y, 'spouse');
    labels.push({ id: e.id, text: '夫妻', x: (a.x + b.x) / 2, y: a.y, kind: 'spouse' });
  }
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
      y: child.y - 43,
      kind: allAdoptive ? 'adoptive' : allStep ? 'step' : 'birth'
    });
    const seen = new Set();
    for (const p of parents) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      const linkForP = parentLinks.find((n) => n.id === p.id);
      const spouse = parents.find(
        (other) => !seen.has(other.id) && neighbors.get(p.id).some((n) => !n.step && n.id === other.id)
      );
      if (spouse) seen.add(spouse.id);
      const lineKind = spouse
        ? (parentLinks.every((n) => n.edge.kind === 'adoptive')
            ? 'adoptive'
            : parentLinks.every((n) => n.edge.kind === 'step')
              ? 'step'
              : 'birth')
        : (linkForP && linkForP.edge.kind) || 'birth';
      const x = spouse ? (spouse.x + p.x) / 2 : p.x,
        y = spouse ? p.y : p.y + 24;
      const mid = child.y - 64;
      line(x, y, x, mid, lineKind);
      line(x, mid, child.x, mid, lineKind);
      line(child.x, mid, child.x, child.y - 22, lineKind);
    }
  }

  // Birth ancestor/descendant sets from any anchor for exact bloodline classification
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
    // 1. Direct spouse
    if ((fullNeighbors.get(anchorId) || []).some((n) => n.step === 0 && n.id === targetId)) {
      return { code: 'spouse', label: KIN_CATEGORIES.spouse };
    }
    // 2. Direct bloodline: strictly upward or strictly downward via birth parent-child edges
    const ancestors = birthWalk(anchorId, -1);
    const descendants = birthWalk(anchorId, 1);
    if (ancestors.has(targetId) || descendants.has(targetId)) {
      return { code: 'direct', label: KIN_CATEGORIES.direct };
    }
    // 3. Collateral bloodline: shares a birth ancestor (walk down from any birth ancestor via birth edges)
    for (const anc of ancestors) {
      const branch = birthWalk(anc, 1);
      if (branch.has(targetId)) {
        return { code: 'collateral', label: KIN_CATEGORIES.collateral };
      }
    }
    // 4. In-law: reachable through a spouse edge along shortest path
    const queue = [{ id: anchorId, viaSpouse: false, viaNonBirth: false }];
    const seen = new Set([anchorId]);
    for (let i = 0; i < queue.length; i++) {
      const cur = queue[i];
      for (const n of fullNeighbors.get(cur.id) || []) {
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

  function kinship(targetId, anchorId = focusId) {
    const anchor = anchorId && byId.get(anchorId);
    if (!anchor) return '';
    if (targetId === anchor.id) return selfNode && anchor.id === selfNode.id ? '本人' : '当前对象';
    const queue = [{ id: anchor.id, path: [], steps: [] }],
      seen = new Set([anchor.id]);
    for (let i = 0; i < queue.length; i++) {
      const current = queue[i];
      for (const n of fullNeighbors.get(current.id) || []) {
        if (seen.has(n.id)) continue;
        seen.add(n.id);
        const p = byId.get(n.id);
        const prefix = n.edge && n.edge.kind === 'adoptive' ? '养' : n.edge && n.edge.kind === 'step' ? '继' : '';
        const role =
          n.step === 0
            ? '配偶'
            : n.step < 0
              ? (prefix ? prefix + ({ male: '父', female: '母' }[p.gender] || '父母') : { male: '父亲', female: '母亲' }[p.gender] || '父母')
              : (prefix ? prefix + ({ male: '子', female: '女' }[p.gender] || '子女') : { male: '儿子', female: '女儿' }[p.gender] || '子女');
        const path = current.path.concat(role);
        const steps = current.steps.concat(n.step);
        if (n.id === targetId) {
          const key = path.join('的');
          const exactMap = {
            父亲的父亲: '爷爷',
            父亲的母亲: '奶奶',
            母亲的父亲: '外公',
            母亲的母亲: '外婆',
            父亲的父亲的父亲: '曾祖父',
            父亲的父亲的母亲: '曾祖母',
            儿子的儿子: '孙子',
            儿子的女儿: '孙女',
            女儿的儿子: '外孙',
            女儿的女儿: '外孙女',
            儿子的配偶: '儿媳',
            女儿的配偶: '女婿',
            配偶的父亲: anchor.gender === 'male' ? '岳父' : anchor.gender === 'female' ? '公公' : '配偶的父亲',
            配偶的母亲: anchor.gender === 'male' ? '岳母' : anchor.gender === 'female' ? '婆婆' : '配偶的母亲'
          };
          if (exactMap[key]) return exactMap[key];
          // Sibling: up 1, down 1
          if (path.length === 2 && steps[0] === -1 && steps[1] === 1) return '兄弟姐妹';
          // Uncle/Aunt: up 2, down 1
          if (path.length === 3 && steps[0] === -1 && steps[1] === -1 && steps[2] === 1) {
            const paternal = path[0] === '父亲';
            const maternal = path[0] === '母亲';
            if (paternal) return p.gender === 'male' ? '伯叔' : p.gender === 'female' ? '姑姑' : '伯叔姑';
            if (maternal) return p.gender === 'male' ? '舅舅' : p.gender === 'female' ? '姨妈' : '舅姨';
          }
          // Nephew/Niece: up 1, down 2
          if (path.length === 3 && steps[0] === -1 && steps[1] === 1 && steps[2] === 1) {
            const sibMale = path[1] === '儿子';
            const sibFemale = path[1] === '女儿';
            if (sibMale) return p.gender === 'male' ? '侄子' : p.gender === 'female' ? '侄女' : '侄辈';
            if (sibFemale) return p.gender === 'male' ? '外甥' : p.gender === 'female' ? '外甥女' : '外甥辈';
          }
          // Cousin: up 2, down 2
          if (path.length === 4 && steps[0] === -1 && steps[1] === -1 && steps[2] === 1 && steps[3] === 1) {
            return path[0] === '父亲' && path[2] === '儿子' ? '堂兄弟姐妹' : '表兄弟姐妹';
          }
          // Sibling's spouse
          if (path.length === 3 && steps[0] === -1 && steps[1] === 1 && steps[2] === 0) {
            return '兄弟姐妹的配偶';
          }
          return key;
        }
        queue.push({ id: n.id, path, steps });
      }
    }
    return '';
  }

  const unlinked = people.filter((p) => !fullNeighbors.get(p.id).length);
  for (const p of nodes) {
    p.kin = kinship(p.id);
    const cat = kinshipCategory(p.id);
    p.kinCategory = cat.code;
    p.kinCategoryLabel = cat.label;
    p.isFocus = p.id === focusId;
    p.isCore = coreIds.has(p.id);
  }
  return {
    width,
    height,
    groups: compactGroups,
    nodes,
    lines,
    labels,
    kinship,
    kinshipCategory,
    focusId,
    coreIds,
    hiddenBranchCount,
    neighbors: fullNeighbors,
    unlinked,
    byId,
    otherRelations: tree.otherRelations
  };
}

module.exports = { graph, KIN_CATEGORIES };
