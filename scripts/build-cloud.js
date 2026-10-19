const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..'), target = path.join(root, 'cloudfunctions/lifeMuseum');
function copy(from, to) { const output = path.join(target, to); fs.mkdirSync(path.dirname(output), { recursive: true }); fs.copyFileSync(path.join(root, from), output); }
['repository', 'operations', 'guidance'].forEach(name => copy('miniprogram/services/' + name + '.js', 'shared/services/' + name + '.js'));
copy('miniprogram/utils/events.js', 'shared/utils/events.js');
['schema', 'prompt', 'errors', 'guide'].forEach(name => copy('server/' + name + '.js', 'ai/' + name + '.js'));
const schemaPath = path.join(target, 'ai/schema.js');
const schemaSource = fs.readFileSync(schemaPath, 'utf8');
if (!schemaSource.includes("require('../miniprogram/utils/events')")) throw new Error('请检查 schema 业务规则引用路径后更新构建脚本');
fs.writeFileSync(schemaPath, schemaSource.replace("require('../miniprogram/utils/events')", "require('../shared/utils/events')"));
copy('server/adapters/qwen.js', 'ai/adapters/qwen.js');
console.log('云函数共享业务规则与千问适配已构建，未复制 .env 或任何密钥。');
