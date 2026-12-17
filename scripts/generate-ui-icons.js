// Vector sources are kept alongside their iconfont collection/author identifiers.
// Rasterize only icons referenced by miniprogram/ at 3x with indexed palette PNGs.
const fs = require('node:fs');
const path = require('node:path');
const sharp = require(require.resolve('sharp', { paths: [
  process.env.NODE_PATH || '',
  path.join(process.env.USERPROFILE || '', '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules')
] }));
const library = require('./hippo-icons.json');
const root = path.resolve(__dirname, '../miniprogram');
const directory = path.join(root, 'assets/ui');
const variants = { ink: '#1f2733', blue: '#146eeb', muted: '#5b6573', white: '#ffffff' };

function collectUsedIcons() {
  const used = new Set();
  const iconNames = Object.keys(library.icons);
  const tones = Object.keys(variants);
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (/\.(wxml|wxss|js|json)$/.test(entry.name)) {
        const text = fs.readFileSync(p, 'utf8');
        for (const match of text.matchAll(/(["'])\/assets\/ui\/([^\r\n]+?\.png)\1/g)) {
          const expr = match[2];
          if (!expr.includes('{{')) {
            used.add(expr);
            continue;
          }
          // Expand dynamic WXML expressions such as `good-{{liked ? 'ink' : 'muted'}}.png`
          // or `{{recording ? 'stop-white' : 'mic-white'}}.png` safely by extracting quoted tokens.
          const prefix = expr.slice(0, expr.indexOf('{{'));
          const suffix = expr.slice(expr.lastIndexOf('}}') + 2);
          const quoted = [...expr.matchAll(/'([a-z0-9-]+)'/g)].map(m => m[1]);
          for (const token of quoted) {
            const candidate = prefix + token + suffix;
            if (/^[a-z0-9-]+-(?:ink|blue|muted|white)\.png$/.test(candidate)) {
              const name = candidate.replace(/-(?:ink|blue|muted|white)\.png$/, '');
              const tone = candidate.match(/-(ink|blue|muted|white)\.png$/)[1];
              if (iconNames.includes(name) && tones.includes(tone)) used.add(candidate);
            }
          }
        }
      }
    }
  }
  walk(root);
  return used;
}

async function run() {
  fs.mkdirSync(directory, { recursive: true });
  const used = collectUsedIcons();
  let totalBytes = 0;
  for (const [name, icon] of Object.entries(library.icons)) {
    for (const [tone, color] of Object.entries(variants)) {
      const filename = `${name}-${tone}.png`;
      const outPath = path.join(directory, filename);
      if (!used.has(filename)) {
        if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
        continue;
      }
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" fill="${color}">${icon.paths.map(d => `<path d="${d}"/>`).join('')}</svg>`;
      await sharp(Buffer.from(svg))
        .resize(96, 96)
        .png({ palette: true, colours: 16, compressionLevel: 9, effort: 10 })
        .toFile(outPath);
      totalBytes += fs.statSync(outPath).size;
    }
  }
  // Remove any leftover PNGs not in the active icon set
  for (const file of fs.readdirSync(directory)) {
    if (file.endsWith('.png') && !used.has(file)) fs.unlinkSync(path.join(directory, file));
  }
  console.log(`Generated ${used.size} active Iconfont 3x PNGs (${(totalBytes / 1024).toFixed(1)} KB total).`);
}
run().catch(error => { console.error(error); process.exitCode = 1; });
