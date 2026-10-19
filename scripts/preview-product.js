// Run sequentially: all verifiers share one isolated WeChat simulator.
const fs = require('node:fs'), path = require('node:path'), { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..'), file = path.join(root, '.checks/product-ui-result.json');
const tasks = [
  ['preview-iterations.js', '--round1'], ['preview-iterations.js', '--round2'], ['preview-iterations.js', '--round3'],
  ['preview-guidance.js'], ['preview-inline-voice.js'], ['preview-reading.js']
];
const result = { passed: false, status: 'running', checks: [], realAI: false, realCloud: false, realMicrophone: false };
fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(result, null, 2));
for (const args of tasks) {
  console.log('正在验证：' + args.join(' '));
  const run = spawnSync(process.execPath, [path.join(root, 'scripts', args[0]), ...args.slice(1)], { cwd: root, encoding: 'utf8', timeout: 180000, maxBuffer: 2 * 1024 * 1024 });
  const passed = run.status === 0 && !run.error; result.checks.push({ command: args.join(' '), passed });
  if (!passed) { result.status = 'failed'; result.error = run.error && run.error.message || run.stderr || run.stdout; fs.writeFileSync(file, JSON.stringify(result, null, 2)); console.error(result.error); process.exit(1); }
  fs.writeFileSync(file, JSON.stringify(result, null, 2)); console.log('通过：' + args.join(' '));
}
result.passed = true; result.status = 'complete'; fs.writeFileSync(file, JSON.stringify(result, null, 2)); console.log('六组隔离界面回归全部通过。');
