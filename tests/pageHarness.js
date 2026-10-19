// Model WeChat's documented nested-path setData semantics in page unit tests.
function applyData(data, patch) {
  Object.entries(patch).forEach(([path, value]) => {
    const parts = path.match(/[^.[\]]+/g); let target = data;
    parts.slice(0, -1).forEach((key, index) => { if (!target[key]) target[key] = /^\d+$/.test(parts[index + 1]) ? [] : {}; target = target[key]; });
    target[parts[parts.length - 1]] = value;
  });
}
module.exports = { applyData };
