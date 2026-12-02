// 使用官方 CLI 处理 JSON 参数，避免 Windows 命令行转义；登录态仍由官方 CLI 管理。
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const cli = path.join(root, '.checks/cloud-admin/node_modules/@cloudbase/cli/dist/standalone/cli.js');
if (!fs.existsSync(cli)) throw new Error('请先按部署说明安装 CloudBase CLI');
let args;
if (process.argv[2] === '--configure-ai') {
  const envId = require('../miniprogram/config').CLOUD_ENV_ID;
  const env = require('node:util').parseEnv(fs.readFileSync(path.join(root, 'deploy/.env'), 'utf8'));
  if (!(env.AI_API_KEY || '').trim()) throw new Error('deploy/.env 尚未填写 AI_API_KEY');
  const values = {
    AI_API_KEY: env.AI_API_KEY.trim(),
    AI_BASE_URL: env.AI_BASE_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    AI_TEXT_MODEL: env.AI_TEXT_MODEL || 'deepseek-v4.1-flash-1017',
    AI_ASR_MODEL: env.AI_ASR_MODEL || 'qwen-audio-3.1-asr-flash',
    AI_TIMEOUT_MS: env.AI_TIMEOUT_MS || '90000'
  };
  // 密钥只进入当前进程内存和官方 HTTPS 配置请求，不进入 argv 命令文本或临时 JSON。
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream);
    stream.write = (chunk, ...rest) => write(String(chunk).split(values.AI_API_KEY).join('[REDACTED]'), ...rest);
  }
  args = ['api', 'scf', 'UpdateFunctionConfiguration', '--body', JSON.stringify({
    FunctionName: 'lifeMuseum', Namespace: envId,
    Environment: { Variables: Object.entries(values).map(([Key, Value]) => ({ Key, Value })) }
  }), '--json', '-e', envId];
} else {
  args = JSON.parse(fs.readFileSync(path.resolve(process.argv[2] || ''), 'utf8'));
  if (!Array.isArray(args) || !args.every(x => typeof x === 'string')) throw new Error('参数文件必须是字符串数组');
}
process.argv = [process.execPath, cli, ...args];
require(cli);
