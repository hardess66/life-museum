// 为 Node.js 22+ 创建独立部署目录；该运行时需随包上传本地安装的依赖。
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const config = require('../miniprogram/config');
if (!config.CLOUD_ENV_ID || !/^[a-zA-Z0-9]+-[a-zA-Z0-9-]{6,}$/.test(config.CLOUD_ENV_ID)) throw new Error('请先配置完整的云环境 ID');
const stage = path.join(root, '.checks/cloud-deploy', randomUUID());
const functionDir = path.join(stage, 'lifeMuseum');
fs.mkdirSync(stage, { recursive: true });
fs.cpSync(path.join(root, 'cloudfunctions/lifeMuseum'), functionDir, {
  recursive: true,
  filter: source => !['node_modules', '.env'].includes(path.basename(source)) && !path.basename(source).startsWith('.env.')
});
const manifest = {
  envId: config.CLOUD_ENV_ID,
  functionRoot: path.relative(root, stage).replace(/\\/g, '/'),
  functions: [{
    name: 'lifeMuseum', handler: 'index.main', type: 'Event', runtime: 'Nodejs22.21',
    timeout: 120, memorySize: 256, installDependency: false,
    ignore: ['.env', '.env.*', '*.log'],
    description: '人生博物馆：微信登录、家族资料同步、千问整理与私有原声'
  }]
};
const manifestPath = path.join(stage, 'cloudbaserc.json');
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
const result = { envId: config.CLOUD_ENV_ID, functionDir, manifestPath };
fs.writeFileSync(path.join(root, '.checks/cloud-deploy-current.json'), JSON.stringify(result, null, 2));
fs.writeFileSync(path.join(root, '.checks/cloud-deploy-args.json'), JSON.stringify([
  'fn', 'deploy', 'lifeMuseum', '--dir', functionDir, '--config-file', manifestPath,
  '--install-dependency', 'false', '--json', '-e', config.CLOUD_ENV_ID
], null, 2));
fs.writeFileSync(path.join(root, '.checks/cloud-update-args.json'), JSON.stringify([
  'fn', 'code', 'update', 'lifeMuseum', '--dir', functionDir, '--config-file', manifestPath,
  '--deployMode', 'cos', '--json', '-e', config.CLOUD_ENV_ID
], null, 2));
console.log(JSON.stringify(result, null, 2));
