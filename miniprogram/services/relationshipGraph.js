// A label always reads: source 是 target 的 label.
function graph(people, relations, selectedId) {
  const byId = new Map(people.map(p => [p.id, p]));
  const valid = relations.filter(r => byId.has(r.source) && byId.has(r.target));
  const adjacent = valid.filter(r => r.source === selectedId || r.target === selectedId);
  const visibleIds = selectedId ? new Set([selectedId, ...adjacent.map(r => r.source === selectedId ? r.target : r.source)]) : new Set(byId.keys());
  const visible = people.filter(p => visibleIds.has(p.id));
  const others = visible.filter(p => p.id !== selectedId);
  const rings = Math.max(1, Math.ceil((Math.sqrt(1 + 4 * others.length / 3) - 1) / 2));
  const size = Math.max(340, rings * 230 + 180), center = size / 2;
  const nodes = [], positions = new Map();
  function place(p, x, y) { const n = { id: p.id, name: p.name, initial: p.name.slice(0, 1), x, y, selected: p.id === selectedId }; nodes.push(n); positions.set(p.id, n); }
  if (selectedId && byId.has(selectedId)) place(byId.get(selectedId), center, center);
  if (!selectedId && others.length === 1) { place(others[0], center, center); others.length = 0; }
  let offset = 0;
  for (let ring = 1; offset < others.length; ring++) {
    const count = Math.min(ring * 6, others.length - offset), radius = ring * 115;
    for (let i = 0; i < count; i++) { const angle = i * Math.PI * 2 / count - Math.PI / 2; place(others[offset + i], center + Math.cos(angle) * radius, center + Math.sin(angle) * radius); }
    offset += count;
  }
  const edges = valid.filter(r => visibleIds.has(r.source) && visibleIds.has(r.target)).map(r => {
    const a = positions.get(r.source), b = positions.get(r.target), dx = b.x - a.x, dy = b.y - a.y;
    return { ...r, x: a.x, y: a.y, length: Math.sqrt(dx * dx + dy * dy), angle: Math.atan2(dy, dx) * 180 / Math.PI, labelX: (a.x + b.x) / 2, labelY: (a.y + b.y) / 2 };
  });
  const nearby = adjacent.map(r => ({ ...r, personId: r.source === selectedId ? r.target : r.source, name: byId.get(r.source === selectedId ? r.target : r.source).name, description: byId.get(r.source).name + ' 是 ' + byId.get(r.target).name + ' 的' + r.label }));
  return { nodes, edges, size, nearby };
}
module.exports = { graph };
