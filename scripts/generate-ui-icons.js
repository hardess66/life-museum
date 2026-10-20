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
      fs.writeFileSync(path.join(directory, `${name}-${tone}.svg`), svg);
      await sharp(Buffer.from(svg)).resize(96, 96).png().toFile(path.join(directory, `${name}-${tone}.png`));
    }
  }
  // Project-owned send arrow: a familiar upright arrow, with a full stem.
  for (const [tone, color] of Object.entries(variants)) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5m-6 6 6-6 6 6"/></svg>`;
    fs.writeFileSync(path.join(directory, `send-${tone}.svg`), svg);
    await sharp(Buffer.from(svg)).resize(96, 96).png().toFile(path.join(directory, `send-${tone}.png`));
  }
  console.log('Generated 7 local vector icons, 4 color variants, with 3x PNGs.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
