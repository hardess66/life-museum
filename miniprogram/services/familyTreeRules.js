function createTreeRules(key) {
const parents = {
  父亲: 'male',
  爸爸: 'male',
  母亲: 'female',
  妈妈: 'female',
  养父: 'male',
  养母: 'female',
  继父: 'male',
  继母: 'female'
};
const children = { 儿子: 'male', 女儿: 'female', 养子: 'male', 养女: 'female', 继子: 'male', 继女: 'female' };
const spouses = { 丈夫: 'male', 老公: 'male', 妻子: 'female', 老婆: 'female', 配偶: '', 夫妻: '' };
const siblings = { 哥哥: 'male', 弟弟: 'male', 姐姐: 'female', 妹妹: 'female', 兄弟姐妹: '' };
const grandparents = {
  爷爷: ['male', 'male'],
  奶奶: ['male', 'female'],
  外公: ['female', 'male'],
  外婆: ['female', 'female'],
  祖父: ['male', 'male'],
  祖母: ['male', 'female'],
  外祖父: ['female', 'male'],
  外祖母: ['female', 'female'],
  曾祖父: ['male', 'male', 'male'],
  曾祖母: ['male', 'male', 'female'],
  外曾祖父: ['female', '', 'male'],
  外曾祖母: ['female', '', 'female'],
  高祖父: ['male', 'male', 'male', 'male'],
  高祖母: ['male', 'male', 'male', 'female'],
  外高祖父: ['female', '', '', 'male'],
  外高祖母: ['female', '', '', 'female']
};
const descendants = {
  孙子: ['male', 'male'],
  孙女: ['male', 'female'],
  外孙: ['female', 'male'],
  外孙女: ['female', 'female'],
  曾孙: ['male', 'male', 'male'],
  曾孙女: ['male', 'male', 'female'],
  外曾孙: ['', 'female', 'male'],
  外曾孙女: ['', 'female', 'female'],
  玄孙: ['male', 'male', 'male', 'male'],
  玄孙女: ['male', 'male', 'male', 'female'],
  外玄孙: ['', '', 'female', 'male'],
  外玄孙女: ['', '', 'female', 'female']
};
const invalid = msg => { throw Object.assign(new Error(msg), { code:'VALIDATION_ERROR' }); };
const owns = (table, label) => Object.prototype.hasOwnProperty.call(table, label);
function distance(edges, from, to) {
  const adjacent = new Map();
  function link(a, b, step) {
    if (!adjacent.has(a)) adjacent.set(a, []);
    adjacent.get(a).push([b, step]);
  }
  for (const edge of edges) {
    const step = edge.type === 'parent' ? 1 : 0;
    link(edge.source, edge.target, step);
    link(edge.target, edge.source, -step);
  }
  const queue = [[from, 0]],
    seen = new Set([from]);
  for (let i = 0; i < queue.length; i++) {
    const [here, level] = queue[i];
    if (here === to) return level;
    for (const [next, step] of adjacent.get(here) || []) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push([next, level + step]);
      }
    }
  }
  return null;
}
function add(f, type, a, b, kind = 'birth') {
  const [source, target] = type === 'spouse' ? [a, b].sort() : [a, b];
  if (source === target) invalid('人物不能与自己建立关系');
  const existing = f.edges.find((e) => e.type === type && e.source === source && e.target === target);
  if (existing) {
    if (type === 'parent') existing.kind = kind;
    return;
  }
  const diff = distance(f.edges, source, target);
  if (diff !== null && diff !== (type === 'spouse' ? 0 : 1)) invalid('与已有辈分冲突，请先调整原关系');
  f.edges.push({
    id: 'edge_' + key(type, source, target),
    type,
    source,
    target,
    ...(type === 'parent' ? { kind } : {})
  });
}
function placeholder(f, child, gender) {
  const parentEdges = f.edges.filter((e) => e.type === 'parent' && e.target === child);
  const match = parentEdges.find((e) => gender && f.treeGenderHints[e.source] === gender);
  if (match) return match.source;
  const id = 'unknown_' + key(child, gender);
  if (!f.treePlaceholders.some((p) => p.id === id))
    f.treePlaceholders.push({ id, child, gender, placeholder: true });
  if (gender) f.treeGenderHints[id] = gender;
  add(f, 'parent', id, child);
  return id;
}
function replacePlaceholder(f, old, replacement) {
  const edges = f.edges.filter((e) => e.source === old || e.target === old);
  f.edges = f.edges.filter((e) => e.source !== old && e.target !== old);
  for (const e of edges)
    add(
      f,
      e.type,
      e.source === old ? replacement : e.source,
      e.target === old ? replacement : e.target,
      e.kind
    );
  f.treePlaceholders = f.treePlaceholders
    .filter((p) => p.id !== old)
    .map((p) => (p.child === old ? { ...p, child: replacement } : p));
  delete f.treeGenderHints[old];
}
function connect(f, source, target, label, form = {}) {
  const kind = form.kind || (/^养/.test(label) ? 'adoptive' : /^继/.test(label) ? 'step' : 'birth');
  if (!['birth', 'adoptive', 'step'].includes(kind)) invalid('请选择亲子关系类型');
  const sex = parents[label] || children[label] || spouses[label] || siblings[label];
  if (sex && form.gender && sex !== form.gender) invalid('亲属关系与人物性别不一致');
  if (typeof sex === 'string' && sex) f.treeGenderHints[source] = sex;
  if (owns(parents, label) || owns(children, label)) {
    const parent = owns(parents, label) ? source : target,
      child = parent === source ? target : source;
    const missing = f.treePlaceholders.find(
      (p) =>
        (!p.gender || p.gender === f.treeGenderHints[parent]) &&
        f.edges.some((e) => e.type === 'parent' && e.source === p.id && e.target === child)
    );
    if (missing && kind === 'birth') replacePlaceholder(f, missing.id, parent);
    add(f, 'parent', parent, child, kind);
  } else if (owns(spouses, label)) add(f, 'spouse', source, target);
  else if (owns(siblings, label)) {
    let shared = f.edges.filter((e) => e.type === 'parent' && e.target === target);
    if (!shared.length) {
      placeholder(f, target, '');
      shared = f.edges.filter((e) => e.type === 'parent' && e.target === target);
    }
    for (const e of shared) add(f, 'parent', e.source, source, e.kind);
  } else if (owns(grandparents, label) || owns(descendants, label)) {
    const up = owns(grandparents, label),
      path = up ? grandparents[label] : descendants[label];
    f.treeGenderHints[source] = path[path.length - 1];
    let child = up ? target : source;
    const ancestor = up ? source : target;
    // A redundant grandparent label can identify an existing parent in the path.
    let chains = [[child]];
    for (const gender of path) {
      chains = chains.flatMap(chain => f.edges.filter(e => e.type === 'parent' && e.target === chain[chain.length - 1] &&
        (!gender || !f.treeGenderHints[e.source] || f.treeGenderHints[e.source] === gender)).map(e => chain.concat(e.source)));
    }
    const matches = chains.filter(chain => chain[chain.length - 1] === ancestor);
    if (matches.length) {
      if (matches.length === 1) path.forEach((gender, i) => { if (gender) f.treeGenderHints[matches[0][i + 1]] = gender; });
      return;
    }
    for (const gender of path.slice(0, -1)) child = placeholder(f, child, gender);
    add(f, 'parent', up ? source : target, child);
  } else invalid('请选择亲子、配偶或兄弟姐妹关系');
}
function treeCatalog(family, people = []) {
  if (Array.isArray(family.edges))
    return {
      edges: family.edges,
      treePlaceholders: family.treePlaceholders || [],
      otherRelations: family.otherRelations || [],
      treeGenderHints: family.treeGenderHints || {}
    };
  let tree = {
    edges: [],
    treePlaceholders: [],
    otherRelations: [],
    treeGenderHints: Object.fromEntries(people.filter((p) => p.gender).map((p) => [p.id, p.gender]))
  };
  const relations = [...(family.relations || [])];
  relations.sort((a, b) => direct(a.label) - direct(b.label));
  for (const r of relations) {
    const candidate = JSON.parse(JSON.stringify(tree));
    try {
      connect(candidate, r.source, r.target, r.label);
      tree = candidate;
    } catch (e) {
      if (e.code !== 'VALIDATION_ERROR') throw e;
      tree.otherRelations.push(r);
    }
  }
  return tree;
}
function direct(label) {
  return owns(parents, label) || owns(children, label) || owns(spouses, label)
    ? 0
    : owns(siblings, label)
      ? 2
      : 1;
}
function connectRelative(family, source, target, label, form) {
  Object.assign(family, treeCatalog(family));
  connect(family, source, target, label, form);
}
return { treeCatalog, connectRelative, replacePlaceholder };
}
module.exports = { createTreeRules };
