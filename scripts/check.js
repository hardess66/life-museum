const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const sources = ['miniprogram', 'scripts', 'cloudfunctions/lifeMuseum', 'deploy'];
let checked = 0;
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) { walk(p); continue; }
    if (p.endsWith('.json')) { JSON.parse(fs.readFileSync(p, 'utf8')); checked++; }
    if (p.endsWith('.js')) { const r = spawnSync(process.execPath, ['--check', p], { encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); checked++; }
  }
}
sources.forEach(dir => { if (fs.existsSync(path.join(root, dir))) walk(path.join(root, dir)); });
const app = JSON.parse(fs.readFileSync(path.join(root, 'miniprogram/app.json')));
const pages = app.pages.concat((app.subPackages || []).flatMap(pkg => pkg.pages.map(p => pkg.root + '/' + p)));
pages.forEach(p => ['.js', '.json', '.wxml', '.wxss'].forEach(ext => { if (!fs.existsSync(path.join(root, 'miniprogram', p + ext))) throw new Error('缺少页面：' + p + ext); }));
(app.tabBar ? app.tabBar.list : []).forEach(tab => ['iconPath', 'selectedIconPath'].forEach(k => {
  const file = path.join(root, 'miniprogram', tab[k]);
  const b = fs.readFileSync(file);
  if (b.length > 40 * 1024 || b.readUInt32BE(16) > 81 || b.readUInt32BE(20) > 81) throw new Error('tabBar 图标超限');
}));
console.log('检查通过：' + checked + ' 个 JS/JSON 文件，' + pages.length + ' 个完整页面及已配置导航资源。WXML 编译须另用微信编译器验证。');
