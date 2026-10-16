const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../cloudfunctions/lifeMuseum');
test('可部署云函数实际加载 SDK 与千问依赖，伪造 event 身份无法登录', async () => {
  const main = require('../cloudfunctions/lifeMuseum').main;
  assert.equal(typeof main, 'function');
  const result = await main({ action: 'login', OPENID: 'forged_identity', APPID: 'forged_app' });
  assert.equal(result.ok, false); assert.equal(result.error.code, 'LOGIN_REQUIRED'); assert.equal(result.userId, null);
});
test('构建产物规则与源文件一致，所有相对依赖均位于云函数内且不包含 .env', () => {
  for (const [source, target] of [['miniprogram/services/repository.js', 'shared/services/repository.js'], ['miniprogram/services/operations.js', 'shared/services/operations.js'], ['miniprogram/utils/events.js', 'shared/utils/events.js'], ['server/adapters/qwen.js', 'ai/adapters/qwen.js']]) assert.equal(fs.readFileSync(path.resolve(__dirname, '..', source), 'utf8'), fs.readFileSync(path.join(root, target), 'utf8'));
  function walk(dir) { for (const item of fs.readdirSync(dir, { withFileTypes: true })) { if (item.name === 'node_modules') continue; const file = path.join(dir, item.name); assert.ok(item.name !== '.env', '云函数不得打包密钥文件'); if (item.isDirectory()) walk(file); else if (item.name.endsWith('.js')) { const source = fs.readFileSync(file, 'utf8'); for (const match of source.matchAll(/require\(['"](\.[^'"]+)['"]\)/g)) { const target = require.resolve(path.resolve(dir, match[1])); assert.ok(target.startsWith(root + path.sep)); assert.ok(fs.existsSync(target)); } } } }
  walk(root);
});
