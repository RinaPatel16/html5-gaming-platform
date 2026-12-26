/// <reference lib="dom" />
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { unzipSync } from 'fflate';
import { existsSync } from 'node:fs';
import { config } from '../config';

/**
 * Developer build checks (DEV-003). A build is a zip of a static HTML5 game with index.html at its root.
 * It is unpacked only after the archive itself passes structural checks, stored outside every web root,
 * and served only from the isolated games origin with the same CSP and sandbox as our own games.
 *
 * The content scan is a built-in, rule-based scanner (no antivirus engine is installed in this environment):
 * it blocks executables and known-bad patterns, and flags risky code for the human reviewer.
 */
export interface DevRules { maxZipMB: number; maxFiles: number; maxUnpackedMB: number; resubmitCooldownHours: number; maxSubmissionsPerDay: number }
export const DEFAULT_DEV_RULES: DevRules = { maxZipMB: 25, maxFiles: 500, maxUnpackedMB: 100, resubmitCooldownHours: 24, maxSubmissionsPerDay: 5 };

export const BUILDS_DIR = process.env.BUILDS_DIR ?? new URL('../../data/builds/', import.meta.url).pathname;

export type Finding = { level: 'fail' | 'warn'; code: string; file?: string; message: string };
export interface CheckReport { ok: boolean; files: number; bytes: number; findings: Finding[]; sdk: boolean; thumbnail: string | null }

const ALLOWED = new Set(['html', 'htm', 'js', 'mjs', 'css', 'json', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'ico', 'mp3', 'ogg', 'oga', 'wav', 'm4a', 'aac', 'mp4', 'webm',
  'woff', 'woff2', 'ttf', 'otf', 'wasm', 'txt', 'xml', 'atlas', 'fnt', 'glb', 'gltf', 'bin', 'data', 'csv', 'md']);
const TEXT = new Set(['html', 'htm', 'js', 'mjs', 'css', 'json', 'svg', 'txt', 'xml', 'md', 'csv']);

/** Reads the zip central directory without unpacking: names, sizes and Unix modes (to catch symlinks and bombs). */
export function zipEntries(buf: Uint8Array): { name: string; compressed: number; size: number; mode: number }[] {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip file');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = [];
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || dv.getUint32(p, true) !== 0x02014b50) throw new Error('corrupt zip directory');
    const compressed = dv.getUint32(p + 20, true), size = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
    const ext = dv.getUint32(p + 38, true);
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nameLen));
    out.push({ name, compressed, size, mode: (ext >>> 16) & 0xffff });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const badPath = (n: string) => n.startsWith('/') || n.includes('\\') || n.includes('\0') || /^[a-zA-Z]:/.test(n) || n.split('/').some((s) => s === '..' || s === '.') || n.length > 200 || n.split('/').length > 10;

/** Byte signatures that never belong in a web game, whatever the file is called. */
function sniff(bytes: Uint8Array): string | null {
  const h = (i: number) => bytes[i];
  if (h(0) === 0x4d && h(1) === 0x5a) return 'Windows executable';
  if (h(0) === 0x7f && h(1) === 0x45 && h(2) === 0x4c && h(3) === 0x46) return 'Linux executable';
  if ((h(0) === 0xcf || h(0) === 0xce) && h(1) === 0xfa && h(2) === 0xed && h(3) === 0xfe) return 'macOS executable';
  if (h(0) === 0x23 && h(1) === 0x21) return 'script with a shebang';
  if (h(0) === 0x50 && h(1) === 0x4b && h(2) === 0x03 && h(3) === 0x04) return 'archive inside the archive';
  return null;
}

const RULES: { level: 'fail' | 'warn'; code: string; re: RegExp; message: string }[] = [
  { level: 'fail', code: 'eicar', re: /X5O!P%@AP\[4\\PZX54\(P\^\)7CC\)7\}\$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!/, message: 'Antivirus test signature found' },
  { level: 'fail', code: 'miner', re: /coinhive|cryptonight|coin-hive|webminer|minero\.cc|stratum\+tcp:\/\//i, message: 'Cryptocurrency mining code is not allowed' },
  { level: 'fail', code: 'external-script', re: /<script[^>]+src\s*=\s*["']?(?:https?:)?\/\//i, message: 'Scripts must be included in the build, not loaded from other sites' },
  { level: 'warn', code: 'external-request', re: /(?:fetch|XMLHttpRequest|WebSocket|EventSource)\s*\(\s*["'`](?:https?|wss?):\/\//, message: 'Calls to other sites are blocked on the games origin; the game must work without them' },
  { level: 'warn', code: 'obfuscation', re: /eval\s*\(\s*(?:atob|unescape|decodeURIComponent)\s*\(|new\s+Function\s*\(\s*atob/, message: 'Obfuscated code (eval of decoded text) needs a closer look' },
  { level: 'warn', code: 'storage-probe', re: /document\.cookie|parent\.document|top\.location\s*=/, message: 'Code reaches for cookies or the parent page; the sandbox blocks this' },
];

export function checkBuild(zip: Uint8Array, rules: DevRules = DEFAULT_DEV_RULES): { report: CheckReport; files: Record<string, Uint8Array> | null; sha256: string } {
  const findings: Finding[] = [];
  const sha256 = createHash('sha256').update(zip).digest('hex');
  const fail = (code: string, message: string, file?: string) => findings.push({ level: 'fail', code, message, ...(file ? { file } : {}) });
  const done = (files: Record<string, Uint8Array> | null, count = 0, bytes = 0, sdk = false, thumbnail: string | null = null) =>
    ({ report: { ok: !findings.some((f) => f.level === 'fail'), files: count, bytes, findings, sdk, thumbnail }, files: findings.some((f) => f.level === 'fail') ? null : files, sha256 });
  if (zip.length > rules.maxZipMB * 1024 * 1024) { fail('too-large', `The zip is over ${rules.maxZipMB} MB`); return done(null); }
  let entries;
  try { entries = zipEntries(zip); } catch (e) { fail('bad-zip', `Could not read the zip: ${(e as Error).message}`); return done(null); }
  const fileEntries = entries.filter((e) => !e.name.endsWith('/'));
  if (fileEntries.length > rules.maxFiles) fail('too-many-files', `More than ${rules.maxFiles} files`);
  const unpacked = fileEntries.reduce((a, e) => a + e.size, 0);
  if (unpacked > rules.maxUnpackedMB * 1024 * 1024) fail('too-large-unpacked', `Unpacked size is over ${rules.maxUnpackedMB} MB`);
  for (const e of entries) {
    if (badPath(e.name)) fail('bad-path', 'File paths must stay inside the build', e.name);
    if ((e.mode & 0o170000) === 0o120000) fail('symlink', 'Links are not allowed', e.name);
    if (e.compressed > 0 && e.size / e.compressed > 200 && e.size > 1024 * 1024) fail('zip-bomb', 'File expands far more than normal compression allows', e.name);
  }
  if (findings.some((f) => f.level === 'fail')) return done(null, fileEntries.length, unpacked);
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(zip); } catch (e) { fail('bad-zip', `Could not unpack the zip: ${(e as Error).message}`); return done(null); }
  // Builds zipped with their folder: accept a single top folder wrapping index.html.
  const names = Object.keys(files).filter((n) => !n.endsWith('/'));
  const top = names.every((n) => n.includes('/')) ? names[0]!.split('/')[0] + '/' : '';
  if (top && names.every((n) => n.startsWith(top))) files = Object.fromEntries(Object.entries(files).filter(([n]) => !n.endsWith('/')).map(([n, v]) => [n.slice(top.length), v]));
  else files = Object.fromEntries(Object.entries(files).filter(([n]) => !n.endsWith('/')));
  if (!files['index.html']) fail('no-index', 'index.html must be at the top of the build');
  let sdk = false;
  for (const [name, bytes] of Object.entries(files)) {
    const base = name.split('/').pop()!;
    const ext = base.includes('.') ? base.split('.').pop()!.toLowerCase() : '';
    if (base.startsWith('.')) { fail('hidden-file', 'Hidden files (like .htaccess or .git) are not allowed', name); continue; }
    if (!ALLOWED.has(ext)) { fail('file-type', `.${ext || '(none)'} files are not allowed in a web game`, name); continue; }
    const s = sniff(bytes);
    if (s) { fail('executable', `${s} is not allowed`, name); continue; }
    if (TEXT.has(ext)) {
      const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      for (const r of RULES) if (r.re.test(text)) findings.push({ level: r.level, code: r.code, file: name, message: r.message });
      if (/['"]h5p['"]/.test(text) || /h5-sdk-v1\.js/.test(text)) sdk = true;
    }
  }
  if (!sdk) findings.push({ level: 'warn', code: 'no-sdk', message: 'The Joyloop SDK was not found; the game will load but cannot report ready, scores or saves' });
  const thumbnail = ['thumb.svg', 'thumb.png', 'thumb.webp', 'thumb.jpg'].find((t) => files[t]) ?? null;
  if (!thumbnail) findings.push({ level: 'warn', code: 'no-thumbnail', message: 'Add thumb.png (or .svg, .webp, .jpg) at the top of the build; a plain placeholder is used until then' });
  return done(files, Object.keys(files).length, unpacked, sdk, thumbnail);
}

/** Writes checked files to the build folder. Paths were validated by checkBuild. */
export function storeBuild(buildId: string, files: Record<string, Uint8Array>) {
  const root = join(BUILDS_DIR, buildId);
  rmSync(root, { recursive: true, force: true });
  for (const [name, bytes] of Object.entries(files)) {
    const dest = join(root, name);
    if (!dest.startsWith(root + '/')) throw new Error('path escaped the build folder');
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, bytes);
  }
}

export interface CertReport { ok: boolean; ranAt: string; checks: { id: string; ok: boolean; detail: string }[]; readyMs: number | null; transferredBytes: number }

/**
 * Certification (DEV-013): loads the build in a real headless browser inside a test host page on another origin,
 * the same way the portal frames it, and checks the SDK handshake, errors, outside requests and mobile layout.
 */
let certQueue: Promise<unknown> = Promise.resolve();
/** One certification at a time: the harness uses a fixed loopback port that the games origin allows to frame builds. */
export function certifyBuild(entryUrl: string, gamesOrigin: string): Promise<CertReport> {
  const run = certQueue.then(() => certifyNow(entryUrl, gamesOrigin));
  certQueue = run.catch(() => undefined);
  return run;
}
async function certifyNow(entryUrl: string, gamesOrigin: string): Promise<CertReport> {
  const { chromium } = await import('playwright');
  const express = (await import('express')).default;
  const host = express();
  host.get('/', (_req, res) => {
    res.type('html').send(`<!doctype html><html><body style="margin:0"><iframe id="f" sandbox="allow-scripts allow-same-origin allow-pointer-lock" style="width:360px;height:640px;border:0"></iframe><script>
      const INIT={protocol:'h5p',v:1,type:'HOST_INIT',payload:{sessionNonce:'cert',mode:'practice',seed:12345,muted:true,reducedMotion:false,locale:'en'}};let loaded=false;
      window.log=[];addEventListener('message',e=>{if(e.origin!==${JSON.stringify(gamesOrigin)})return;log.push({at:performance.now(),type:e.data&&e.data.type,data:e.data});
        if(loaded&&e.data&&e.data.type==='GAME_HELLO')f.contentWindow.postMessage(INIT,${JSON.stringify(gamesOrigin)});});
      const f=document.getElementById('f');f.onload=()=>{window.loadedAt=performance.now();loaded=true;f.contentWindow.postMessage(INIT,${JSON.stringify(gamesOrigin)});};
      f.src=${JSON.stringify(entryUrl)}+'?host='+encodeURIComponent(location.origin);
    </script></body></html>`);
  });
  const server = await new Promise<import('node:http').Server>((resolve) => { const s = host.listen(config.certPort, '127.0.0.1', () => resolve(s)); });
  const port = (server.address() as import('node:net').AddressInfo).port;
  // CERT_CHROMIUM points at a preinstalled browser when Playwright's own download is absent.
  const exe = process.env.CERT_CHROMIUM ?? (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  const checks: CertReport['checks'] = [];
  let readyMs: number | null = null, bytes = 0;
  try {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const errors: string[] = [];
    const outside: string[] = [];
    const gameHost = new URL(gamesOrigin).host;
    page.on('console', (m) => { if (m.type() === 'error' && m.location().url.includes(gameHost)) errors.push(m.text().slice(0, 200)); });
    page.on('pageerror', (e) => errors.push(e.message.slice(0, 200)));
    page.on('request', (r) => { const u = new URL(r.url()); if (u.host !== gameHost && u.host !== `127.0.0.1:${port}` && !u.protocol.startsWith('data') && !u.protocol.startsWith('blob')) outside.push(u.origin); });
    page.on('response', async (r) => { if (new URL(r.url()).host === gameHost) bytes += Number(r.headers()['content-length'] ?? 0) || (await r.body().catch(() => Buffer.alloc(0))).length; });
    await page.goto(`http://127.0.0.1:${port}/`);
    const ready = await page.waitForFunction(() => (window as unknown as { log: { type: string; at: number }[] }).log.find((m) => m.type === 'GAME_READY' && (m as unknown as { data: { nonce?: string } }).data?.nonce === 'cert'), null, { timeout: 10_000 }).then(() => true).catch(() => false);
    if (ready) readyMs = Math.round(await page.evaluate(() => { const w = window as unknown as { log: { type: string; at: number }[] }; return w.log.find((m) => m.type === 'GAME_READY' && (m as unknown as { data: { nonce?: string } }).data?.nonce === 'cert')!.at; }));
    checks.push({ id: 'sdk-ready', ok: ready, detail: ready ? `Reported ready after ${readyMs} ms` : 'The game did not report ready for the session within 10 seconds. Include the SDK and call ready() inside your init handler, after the platform starts the session.' });
    const msgs = await page.evaluate(() => (window as unknown as { log: { data: unknown }[] }).log.map((m) => m.data));
    const malformed = msgs.filter((m) => !m || typeof m !== 'object' || (m as { protocol?: string }).protocol !== 'h5p').length;
    // The player drops anything sent before the session starts (it carries no session nonce), so a game that does that looks broken to players.
    const early = msgs.filter((m) => m && typeof m === 'object' && (m as { protocol?: string }).protocol === 'h5p' && (m as { type?: string }).type !== 'GAME_HELLO' && (m as { nonce?: string }).nonce !== 'cert').length;
    checks.push({ id: 'protocol', ok: malformed === 0 && early === 0, detail: malformed ? `${malformed} messages were not valid SDK messages` : early ? `${early} messages were sent before the session started; the player ignores them. Wait for init before calling the SDK.` : `${msgs.length} SDK messages, all valid` });
    // Pause and resume must not break the game.
    await page.evaluate((o) => { const f = document.getElementById('f') as HTMLIFrameElement; f.contentWindow!.postMessage({ protocol: 'h5p', v: 1, type: 'HOST_PAUSE', payload: {} }, o); f.contentWindow!.postMessage({ protocol: 'h5p', v: 1, type: 'HOST_RESUME', payload: {} }, o); }, gamesOrigin);
    await page.waitForTimeout(500);
    checks.push({ id: 'no-errors', ok: errors.length === 0, detail: errors.length ? `Errors: ${errors.slice(0, 3).join(' | ')}` : 'No script errors' });
    checks.push({ id: 'no-outside-requests', ok: outside.length === 0, detail: outside.length ? `Tried to reach: ${[...new Set(outside)].slice(0, 3).join(', ')}` : 'Everything loaded from the build' });
    const frame = page.frames().find((f) => f.url().startsWith(gamesOrigin));
    const fits = frame ? await frame.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1).catch(() => false) : false;
    checks.push({ id: 'mobile-fit', ok: fits, detail: fits ? 'Fits a 360 px wide phone screen' : 'Content is wider than a 360 px phone screen' });
    checks.push({ id: 'load-size', ok: bytes <= 15 * 1024 * 1024, detail: `${Math.round(bytes / 1024)} KB downloaded before ready` });
  } finally {
    await browser.close();
    server.close();
  }
  return { ok: checks.every((c) => c.ok), ranAt: new Date().toISOString(), checks, readyMs, transferredBytes: bytes };
}

/** Similar names someone could use to pass as us or another developer (DEV-001 impersonation safeguards). */
export function confusable(name: string) {
  return name.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/0/g, 'o').replace(/[1!|]/g, 'l').replace(/3/g, 'e').replace(/4/g, 'a').replace(/5/g, 's').replace(/7/g, 't').replace(/rn/g, 'm').replace(/[^a-z]/g, '').replace(/i/g, 'l');
}
export const RESERVED_NAMES = ['joyloop', 'admin', 'administrator', 'staff', 'support', 'official', 'moderator', 'security', 'help', 'h5platform', 'h5platformstudio', 'joyloopstudio', 'joyloopgames', 'system'];
