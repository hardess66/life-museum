const { createTreeRules } = require('./familyTreeRules');
// Local keys identify preview nodes only. Persisted edges always come from the server.
const { treeCatalog } = createTreeRules((...parts) => parts.map(encodeURIComponent).join(':'));
function graph(family) {
  const tree = treeCatalog(family, family.people);

  const hints = tree.treeGenderHints || {};
  const people = family.people.map((p) => ({
    id: p.id,
    name: p.name,
    initial: p.name.slice(0, 1),
    gender: p.gender || hints[p.id] || '',
    birthYear: p.birthYear,
    deceased: p.deceased,
    isSelf: p.isSelf,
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
  const edges = (tree.edges || []).filter((e) => byId.has(e.source) && byId.has(e.target));
  const neighbors = new Map([...byId.keys()].map((id) => [id, []]));
  for (const e of edges) {
    const parent = e.type === 'parent';
    neighbors.get(e.source).push({ id: e.target, step: parent ? 1 : 0, edge: e });
    neighbors.get(e.target).push({ id: e.source, step: parent ? -1 : 0, edge: e });
  }
  const levels = new Map();
  for (const id of byId.keys()) {
    if (levels.has(id)) continue;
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
    if (!neighbors.get(p.id).length || positioned.has(p.id)) continue;
    const level = levels.get(p.id);
    const row = groups[level] || (groups[level] = { level, people: [] });
    const pair = [
      p,
      ...neighbors
        .get(p.id)
        .filter((n) => !n.step)
        .map((n) => byId.get(n.id))
    ];
    for (const n of pair)
      if (!positioned.has(n.id)) {
        row.people.push(n);
        positioned.add(n.id);
      }
  }
  const nodes = [];
  const spacing = 116;
  for (const row of groups) {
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
    // Keep siblings centred under their parents while keeping each couple together.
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
    height = Math.max(140, (groups.length - 1) * 174 + 140);
  for (const p of nodes) p.x += (width - span) / 2 - minX;
  const lines = [],
    labels = [];
  const line = (x1, y1, x2, y2) =>
    lines.push({
      id: lines.length,
      x1,
      y1,
      x2,
      y2,
      left: Math.min(x1, x2),
      top: Math.min(y1, y2),
      width: Math.max(1, Math.abs(x2 - x1)),
      height: Math.max(1, Math.abs(y2 - y1))
    });
  for (const e of edges.filter((e) => e.type === 'spouse')) {
    const a = byId.get(e.source),
      b = byId.get(e.target);
    line(a.x, a.y, b.x, b.y);
    labels.push({ id: e.id, text: '夫妻', x: (a.x + b.x) / 2, y: a.y });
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
    if (parentLinks.every((n) => n.edge.kind === 'adoptive'))
      relation = { male: '养子', female: '养女' }[child.gender] || '收养';
    if (parentLinks.every((n) => n.edge.kind === 'step'))
      relation = { male: '继子', female: '继女' }[child.gender] || '继亲';
    labels.push({ id: 'child-' + child.id, text: relation, x: child.x, y: child.y - 43 });
    const seen = new Set();
    for (const p of parents) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      const spouse = parents.find(
        (other) => !seen.has(other.id) && neighbors.get(p.id).some((n) => !n.step && n.id === other.id)
      );
      if (spouse) seen.add(spouse.id);
      const x = spouse ? (spouse.x + p.x) / 2 : p.x,
        y = spouse ? p.y : p.y + 24;
      const mid = child.y - 64;
      line(x, y, x, mid);
      line(x, mid, child.x, mid);
      line(child.x, mid, child.x, child.y - 22);
    }
  }
  function kinship(id) {
    const self = people.find((p) => p.isSelf);
    if (!self) return '';
    if (id === self.id) return '本人';
    const queue = [{ id: self.id, path: [] }],
      seen = new Set([self.id]);
    for (let i = 0; i < queue.length; i++) {
      const current = queue[i];
      for (const n of neighbors.get(current.id)) {
        if (seen.has(n.id)) continue;
        seen.add(n.id);
        const p = byId.get(n.id);
        const role =
          n.step === 0
            ? '配偶'
            : n.step < 0
              ? { male: '父亲', female: '母亲' }[p.gender] || '父母'
              : { male: '儿子', female: '女儿' }[p.gender] || '子女';
        const path = current.path.concat(role);
        if (n.id === id) {
          const key = path.join('的');
          return (
            {
              父亲的父亲: '爷爷',
              父亲的母亲: '奶奶',
              母亲的父亲: '外公',
              母亲的母亲: '外婆',
              儿子的儿子: '孙子',
              儿子的女儿: '孙女',
              女儿的儿子: '外孙',
              女儿的女儿: '外孙女'
            }[key] ||
            (path.length === 2 &&
            ['父亲', '母亲', '父母'].includes(path[0]) &&
            ['儿子', '女儿', '子女'].includes(role)
              ? '兄弟姐妹'
              : key)
          );
        }
        queue.push({ id: n.id, path });
      }
    }
    return '';
  }
  const unlinked = people.filter((p) => !neighbors.get(p.id).length);
  for (const p of nodes) p.kin = kinship(p.id);
  return {
    width,
    height,
    groups,
    nodes,
    lines,
    labels,
    kinship,
    neighbors,
    unlinked,
    byId,
    otherRelations: tree.otherRelations
  };
}
module.exports = { graph };
