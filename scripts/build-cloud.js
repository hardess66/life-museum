const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..'), target = path.join(root, 'cloudfunctions/lifeMuseum');
function copy(from, to) { const output = path.join(target, to); fs.mkdirSync(path.dirname(output), { recursive: true }); fs.copyFileSync(path.join(root, from), output); }
['repository', 'operations', 'guidance', 'promptCorpus', 'recordDeletion', 'contribution', 'storyLinks', 'storyRevision', 'familyTreeRules', 'sensitiveGuard'].forEach(name => copy('miniprogram/services/' + name + '.js', 'shared/services/' + name + '.js'));
copy('miniprogram/utils/events.js', 'shared/utils/events.js');
copy('miniprogram/services/memoryTime.js', 'shared/services/memoryTime.js');
console.log('云函数共享业务规则已构建；AI 源码直接维护于 cloudfunctions/lifeMuseum/ai，不复制密钥。');
