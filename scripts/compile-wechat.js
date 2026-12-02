const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..'), mini = path.join(root, 'miniprogram');
const compiler = process.env.WECHAT_COMPILER_DIR || 'C:/Program Files (x86)/Tencent/微信web开发者工具/resources/app.asar.unpacked/node_modules/wcc-exec';
const out = path.join(root, '.checks'); fs.mkdirSync(out, { recursive: true });
const app = JSON.parse(fs.readFileSync(path.join(mini, 'app.json')));
const pages = app.pages.concat((app.subPackages || []).flatMap(pkg => pkg.pages.map(p => pkg.root + '/' + p)));
const components = fs.readdirSync(path.join(mini, 'components')).map(name => 'components/' + name + '/index');
const templates = pages.concat(components).map(p => p + '.wxml');
const styles = ['app.wxss'].concat(pages.concat(components).map(p => p + '.wxss'));
for (const [program, files, output] of [['wcc.exe', templates, 'compiled-wxml.js'], ['wcsc.exe', styles, 'compiled-wxss.js']]) {
  if (!fs.existsSync(path.join(compiler, program))) throw new Error('请设置 WECHAT_COMPILER_DIR 为微信开发者工具 wcc-exec 目录');
  const r = spawnSync(path.join(compiler, program), ['-o', path.join(out, output), ...files], { cwd: mini, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(program + ' failed: ' + r.stdout + r.stderr);
  console.log(program + ' 编译通过（' + files.length + ' 个文件）');
}
