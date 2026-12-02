// Vector sources are kept alongside their iconfont collection/author identifiers.
// Rasterize at 3x for consistent rendering on native WeChat image components.
const fs = require('node:fs');
const path = require('node:path');
const sharp = require(require.resolve('sharp', { paths: [
  process.env.NODE_PATH || '',
  path.join(process.env.USERPROFILE || '', '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules')
] }));
const library = require('./hippo-icons.json');
const directory = path.resolve(__dirname, '../miniprogram/assets/ui');
async function run() {
  fs.mkdirSync(directory, { recursive: true });
  const variants = { ink: '#202124', blue: '#205fcc', muted: '#656b73', white: '#ffffff' };
  for (const [name, icon] of Object.entries(library.icons)) {
    for (const [tone, color] of Object.entries(variants)) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" fill="${color}">${icon.paths.map(d => `<path d="${d}"/>`).join('')}</svg>`;
      await sharp(Buffer.from(svg)).resize(96, 96).png().toFile(path.join(directory, `${name}-${tone}.png`));
    }
  }
  console.log(`Generated ${Object.keys(library.icons).length} Iconfont vector icons, 4 color variants, with 3x PNGs.`);
}
run().catch(error => { console.error(error); process.exitCode = 1; });
