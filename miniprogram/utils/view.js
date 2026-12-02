function same(a, b) { return a === b || a !== undefined && b !== undefined && typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b); }
// Keep unchanged data off the JS/render bridge. Stable lists append by index.
function updateView(page, values, lists = []) {
  const patch = {};
  Object.keys(values).forEach(key => {
    const before = page.data[key], after = values[key];
    if (same(before, after)) return;
    if (lists.includes(key) && Array.isArray(before) && Array.isArray(after) && before.length && after.length >= before.length && before.every((item, i) => item.id === after[i].id)) {
      after.forEach((item, i) => { if (!same(before[i], item)) patch[key + '[' + i + ']'] = item; });
    } else patch[key] = after;
  });
  if (Object.keys(patch).length) page.setData(patch);
  return patch;
}
module.exports = { updateView };
