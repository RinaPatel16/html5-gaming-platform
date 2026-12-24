// Publishing bridge export (CMP-002): packages a built game to run outside Joyloop.
// Usage (from games/, after `node scripts/build.mjs`): node scripts/export.mjs <slug> [--bridge=postmessage|local|react-native] [--out=export]
// The output folder (and a .zip when the `zip` tool is present) holds index.html, game.js and media, with the bridge
// switched on. Ranked play, daily challenges, live rooms and cloud saves stay Joyloop-only; saves are kept on the device.
// Publishing a game on another portal means accepting that portal's terms: that needs the owner's approval.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const slug = args.find((a) => !a.startsWith('--'));
const opt = (k, d) => args.find((a) => a.startsWith(`--${k}=`))?.split('=')[1] ?? d;
const bridge = opt('bridge', 'postmessage');
if (!slug || !/^[a-z0-9-]{2,60}$/.test(slug)) { console.error('usage: node scripts/export.mjs <slug> [--bridge=postmessage|local|react-native] [--out=export]'); process.exit(2); }
if (!['postmessage', 'local', 'react-native'].includes(bridge)) { console.error('bridge must be postmessage, local or react-native'); process.exit(2); }
const src = join(root, 'dist', slug);
if (!existsSync(join(src, 'index.html'))) { console.error(`dist/${slug} not found: run node scripts/build.mjs first`); process.exit(1); }
const outRoot = join(root, opt('out', 'export'));
const out = join(outRoot, `${slug}-${bridge}`);
rmSync(out, { recursive: true, force: true });
mkdirSync(outRoot, { recursive: true });
cpSync(src, out, { recursive: true });
const html = readFileSync(join(out, 'index.html'), 'utf8');
const flag = `<script>window.__JOYLOOP_BRIDGE__=${JSON.stringify(bridge)};window.__JOYLOOP_GAME__=${JSON.stringify(slug)};</script>`;
if (!html.includes('<script src="game.js">')) { console.error('unexpected index.html layout'); process.exit(1); }
writeFileSync(join(out, 'index.html'), html.replace('<script src="game.js">', `${flag}<script src="game.js">`));
writeFileSync(join(out, 'README.txt'), `${slug}: Joyloop game, ${bridge} bridge build.

${bridge === 'postmessage' ? `Frame index.html on your site. The game posts messages to its parent window:
  { protocol: 'joyloop-bridge/1', event, data }
  event: ready | gameplayStart | gameplayStop | score | levelComplete | gameOver | error
Send commands back with frame.contentWindow.postMessage({ protocol: 'joyloop-bridge/1', command }, '*'):
  command: pause | resume | mute | unmute
Add ?origin=https://your-site.example to the frame URL so the game only talks to your page.` : 'Open index.html directly (no parent page needed).'}
Saves are kept in the browser's local storage. Ranked play, daily challenges and live rooms need Joyloop.
`);
const zip = spawnSync('zip', ['-qr', `${out}.zip`, '.'], { cwd: out });
console.log(`exported ${out}${zip.status === 0 ? ` and ${out}.zip` : ' (zip tool not found: folder only)'}`);
