const { createHash } = require('node:crypto');
const { failure } = require('./shared/services/operations');

const { createTreeRules } = require('./shared/services/familyTreeRules');
const { treeCatalog, connectRelative, replacePlaceholder } = createTreeRules((...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0,32));
async function loadTreeCatalog(store, family, people) {
  if (Array.isArray(family.edges) || family.mergeLock || family.mergedInto)
    return treeCatalog(family, people);
  return store.transaction(async (tx) => {
    const current = await tx.get('families', family.id);
    if (!current) failure('NOT_FOUND', '家庭已变更，请刷新');
    const tree = treeCatalog(current, people);
    if (!Array.isArray(current.edges) && !current.mergeLock && !current.mergedInto) {
      await tx.set('families', family.id, { ...current, ...tree });
    }
    return tree;
  });
}
module.exports = { treeCatalog, loadTreeCatalog, connectRelative, replacePlaceholder };
