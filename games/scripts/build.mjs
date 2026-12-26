// Builds each original game into dist/<slug>/{index.html, game.js, thumb.svg}.
// Output is fully self-contained (no CDNs, no third-party assets) for the isolated games origin.
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, statSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const GAMES = [
  ['glowworm', 'Glowworm', '#0b1020'],
  ['pair-bloom', 'Pair Bloom', '#12201a'],
  ['sprint-sums', 'Sprint Sums', '#1a1230'],
  ['reflex-lab', 'Reflex Lab', '#101a24'],
  ['prism-breaker', 'Prism Breaker', '#0d0b1e'],
  ['mine-meadow', 'Mine Meadow', '#1a2e1c'],
  ['orchard-merge', 'Orchard Merge', '#24170e'],
  ['stack-four', 'Stack Four', '#0f1a3a'],
  ['number-garden', 'Number Garden', '#14241a'],
  ['word-weave', 'Word Weave', '#1d1530'],
  ['pop-drift', 'Pop Drift', '#0e1a2b'],
  ['trail-runner', 'Trail Runner', '#2a1a10'],
  ['lane-dodge', 'Lane Dodge', '#151515'],
  ['cross-and-ring', 'Cross and Ring', '#10202a'],
  ['tower-tactics', 'Tower Tactics', '#1e1a12'],
  // Plays player-made mini games from template settings (STU-013). Not listed as a game of its own.
  ['mini-maker', 'Mini game', '#0b0e1e'],
];
const css = readFileSync(join(root, 'src/shared/shell.css'), 'utf8');
const report = [];
const perf = [];
for (const [slug, title, bg] of GAMES) {
  const out = join(root, 'dist', slug);
  mkdirSync(out, { recursive: true });
  await build({ entryPoints: [join(root, 'src', slug, 'main.ts')], bundle: true, minify: true, format: 'iife', target: ['es2020', 'safari15', 'chrome90', 'firefox90'], outfile: join(out, 'game.js'), legalComments: 'none' });
  writeFileSync(join(out, 'index.html'), `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<meta name="color-scheme" content="dark">
<title>${title}</title>
<style>${css}body{background:${bg}}</style>
</head><body><main id="app" aria-label="${title} game"></main><script src="game.js"></script></body></html>`);
  copyFileSync(join(root, 'src', slug, 'thumb.svg'), join(out, 'thumb.svg'));
  const media = join(root, 'media', slug);
  if (existsSync(media)) {
    mkdirSync(join(out, 'media'), { recursive: true });
    for (const f of readdirSync(media)) copyFileSync(join(media, f), join(out, 'media', f));
  }
  const kb = (statSync(join(out, 'game.js')).size + statSync(join(out, 'index.html')).size) / 1024;
  report.push(`${slug}: ${kb.toFixed(1)} KB`);
  perf.push({ slug, bytes: statSync(join(out, 'game.js')).size + statSync(join(out, 'index.html')).size + statSync(join(out, 'thumb.svg')).size });
}
// Offline Game Vault support files (PRF-005), served from the games origin root.
for (const f of ['sw.js', 'vault.js']) copyFileSync(join(root, 'static', f), join(root, 'dist', f));
// Measured download sizes for the Performance Lab page (INN-013).
writeFileSync(join(root, 'dist', 'perf.json'), JSON.stringify({ builtAt: new Date().toISOString(), games: perf }, null, 1));
// Developer SDK (DEV-014): one self-contained file developers include in their own builds as sdk/h5-sdk-v1.js.
mkdirSync(join(root, 'dist', 'sdk'), { recursive: true });
await build({ entryPoints: [join(root, '..', 'packages', 'sdk', 'src', 'client.ts')], bundle: true, minify: true, format: 'iife', globalName: 'JoyloopSDK', target: ['es2020'], outfile: join(root, 'dist', 'sdk', 'h5-sdk-v1.js'), legalComments: 'none' });
// The same SDK as an ES module, for engines whose scripts are modules (Construct 3).
await build({ entryPoints: [join(root, '..', 'packages', 'sdk', 'src', 'client.ts')], bundle: true, minify: true, format: 'esm', target: ['es2020'], outfile: join(root, 'dist', 'sdk', 'h5-sdk-v1.mjs'), legalComments: 'none' });
console.log('Built games:\n  ' + report.join('\n  '));

// Starter games for the developer academy (DEV-014), zipped ready to upload: the SDK (and Phaser for the Phaser one)
// are copied in, because builds can't load outside scripts. They are also unpacked under dist/starters for the inspector.
{
  const { zipSync } = await import('fflate');
  const sdkFile = readFileSync(join(root, 'dist', 'sdk', 'h5-sdk-v1.js'));
  const phaser = readFileSync(join(root, 'node_modules', 'phaser', 'dist', 'phaser.min.js'));
  for (const name of ['plain-js', 'phaser']) {
    const dir = join(root, 'starters', name);
    const files = Object.fromEntries(readdirSync(dir).map((f) => [f, new Uint8Array(readFileSync(join(dir, f)))]));
    files['sdk/h5-sdk-v1.js'] = new Uint8Array(sdkFile);
    if (name === 'phaser') files['lib/phaser.min.js'] = new Uint8Array(phaser);
    const out = join(root, 'dist', 'starters', name);
    for (const [f, data] of Object.entries(files)) { mkdirSync(dirname(join(out, f)), { recursive: true }); writeFileSync(join(out, f), data); }
    writeFileSync(join(root, 'dist', 'starters', `${name}.zip`), zipSync(files, { level: 9 }));
  }
  // Engine kits (DEV-014): project files for Unity and Construct, with the SDK in the place each engine needs it.
  const walk = (dir, pre = '') => readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(join(dir, e.name), `${pre}${e.name}/`) : [[`${pre}${e.name}`, new Uint8Array(readFileSync(join(dir, e.name)))]]);
  const kits = {
    'unity-kit': { 'Assets/WebGLTemplates/Joyloop/sdk/h5-sdk-v1.js': new Uint8Array(sdkFile) },
    'construct-kit': { 'h5-sdk-v1.mjs': new Uint8Array(readFileSync(join(root, 'dist', 'sdk', 'h5-sdk-v1.mjs'))) },
  };
  for (const [name, extra] of Object.entries(kits)) {
    const files = { ...Object.fromEntries(walk(join(root, 'starters', name))), ...extra };
    writeFileSync(join(root, 'dist', 'starters', `${name}.zip`), zipSync(files, { level: 9 }));
  }
}
