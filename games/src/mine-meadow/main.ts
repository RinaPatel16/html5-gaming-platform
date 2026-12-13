/**
 * Mine Meadow uses real buttons for every patch so it works with screen readers, keyboard and switch access.
 * When embedded, patches are revealed by the server one at a time (server-reveal); standalone, the layout is local.
 */
import { minemeadow } from '@h5/games-core';
import { iconButton, modeTag, Overlay, Sound, Progress } from '../shared/shell';
import { H5Game } from '@h5/sdk/client';

type Size = minemeadow.MeadowSize;
const app = document.getElementById('app')!;
const sdk = new H5Game();
const progress = new Progress(sdk, 'mine-meadow');
const sound = new Sound();
const style = document.createElement('style');
style.textContent = `.mm{display:grid;gap:3px;padding:56px 10px 10px;width:min(100%,calc(100vh - 50px),94vw);margin:auto}
.mm button{aspect-ratio:1;border:0;border-radius:6px;font:800 clamp(12px,3.4vmin,22px) system-ui;cursor:pointer;padding:0;background:linear-gradient(160deg,#4f9b4a,#2f6b36);color:#fff;box-shadow:inset 0 -3px 0 #0003}
.mm button:focus-visible{outline:3px solid #ffd166;outline-offset:1px;position:relative;z-index:1}
.mm button.open{background:#e9dfc4;color:#3a2a10;box-shadow:none;cursor:default}
.mm button.flag{background:linear-gradient(160deg,#7a5ab8,#4a3480)}
.mm button.thistle{background:#b8455f}
.mm .n1{color:#2156b0}.mm .n2{color:#2a7a2a}.mm .n3{color:#b02121}.mm .n4{color:#4b2a9a}.mm .n5{color:#8a3b00}.mm .n6{color:#00727a}.mm .n7,.mm .n8{color:#222}`;
document.head.appendChild(style);

const hud = document.createElement('div');
hud.className = 'hud';
const info = document.createElement('span');
info.className = 'pill';
const right = document.createElement('div');
right.style.cssText = 'display:flex;gap:6px';
let flagMode = false;
const flagBtn = iconButton('Mark mode: taps mark thistles instead of opening', '🚩 Mark', () => { flagMode = !flagMode; flagBtn.setAttribute('aria-pressed', String(flagMode)); flagBtn.style.background = flagMode ? '#7a5ab8' : ''; });
flagBtn.setAttribute('aria-pressed', 'false');
const muteBtn = iconButton('Mute sound', '🔊', () => setMuted(!sound.muted));
right.append(flagBtn, muteBtn);
hud.append(info, right);
const grid = document.createElement('div');
grid.className = 'mm';
grid.setAttribute('role', 'grid');
grid.setAttribute('aria-label', 'Meadow');
const live = document.createElement('div');
live.className = 'sr-only';
live.setAttribute('aria-live', 'polite');
app.append(hud, grid, live);
const overlay = new Overlay(app);

let size: Size = 'small';
let w = 9, h = 9, thistles = 10;
let faces: number[] = [];      // -1 unknown, 0-8 count, 9 thistle
let open: boolean[] = [];
let flags: boolean[] = [];
let opens: number[] = [];
let local = minemeadow.createMeadow('small');
let buttons: HTMLButtonElement[] = [];
let running = false, busy = false, startedAt = 0, firstAt = 0, timer = 0;

function setMuted(m: boolean) { sound.muted = m; muteBtn.textContent = m ? '🔇' : '🔊'; }
const safeOpened = () => open.filter((o, i) => o && faces[i] !== minemeadow.THISTLE).length;
const estimate = (won: boolean) => {
  const secs = firstAt ? (performance.now() - firstAt) / 1000 : 0;
  return safeOpened() * 10 + (won ? 500 * (size === 'large' ? 2 : 1) + Math.max(0, minemeadow.MEADOW_TIME_BONUS_SECONDS - Math.floor(secs)) * 2 : 0);
};
function updateInfo() {
  const secs = firstAt ? Math.floor((performance.now() - firstAt) / 1000) : 0;
  info.textContent = `Thistles ${thistles - flags.filter(Boolean).length} · ${secs}s`;
}

function intro() {
  running = false;
  clearInterval(timer);
  overlay.show(`${modeTag(sdk.mode)}<h1>Mine Meadow</h1>${progress.summaryHtml()}<p>Open every patch that has no thistle. Numbers tell you how many thistles touch a patch. Your first patch is always safe.</p><p><small>Mark suspected thistles with F, right-click, a long press or the Mark button.</small></p>`,
    ([['small', 'Small · 9×9'], ['large', 'Large · 12×12']] as [Size, string][])
      .filter(([s]) => !sdk.fixedVariant || s === sdk.fixedVariant)
      .sort((a, b) => Number(b[0] === progress.data.prefs.size) - Number(a[0] === progress.data.prefs.size))
      .map(([s, label], i) => ({ label, onClick: () => begin(s), secondary: i > 0 })));
}

function begin(s: Size) {
  size = s;
  if (progress.data.prefs.size !== s) progress.setPref('size', s);
  ({ w, h, thistles } = minemeadow.MEADOW[s]);
  faces = Array(w * h).fill(-1); open = Array(w * h).fill(false); flags = Array(w * h).fill(false); opens = [];
  local = minemeadow.createMeadow(s);
  running = true; busy = false; firstAt = 0;
  startedAt = performance.now();
  grid.style.gridTemplateColumns = `repeat(${w}, 1fr)`;
  grid.innerHTML = '';
  buttons = faces.map((_, i) => {
    const b = document.createElement('button');
    let press = 0;
    b.addEventListener('click', () => { if (flagMode) toggleFlag(i); else void openAt(i); });
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); toggleFlag(i); });
    b.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') press = window.setTimeout(() => { press = -1; toggleFlag(i); }, 450); });
    b.addEventListener('pointerup', (e) => { if (press === -1) e.preventDefault(); clearTimeout(press); });
    b.addEventListener('keydown', (e) => nav(e, i));
    grid.appendChild(b);
    return b;
  });
  render();
  overlay.hide();
  buttons[Math.floor((w * h) / 2)]?.focus();
  sdk.start();
  clearInterval(timer);
  timer = window.setInterval(updateInfo, 1000);
  updateInfo();
}

function render() {
  faces.forEach((f, i) => {
    const b = buttons[i]!;
    const x = (i % w) + 1, y = Math.floor(i / w) + 1;
    if (open[i]) {
      b.className = f === minemeadow.THISTLE ? 'open thistle' : `open n${f}`;
      b.textContent = f === minemeadow.THISTLE ? '✱' : f ? String(f) : '';
      b.setAttribute('aria-label', `Row ${y}, column ${x}: ${f === minemeadow.THISTLE ? 'thistle' : f ? `${f} thistle${f === 1 ? '' : 's'} nearby` : 'clear'}`);
    } else {
      b.className = flags[i] ? 'flag' : '';
      b.textContent = flags[i] ? '🚩' : '';
      b.setAttribute('aria-label', `Row ${y}, column ${x}: ${flags[i] ? 'marked' : 'unopened'}`);
    }
  });
}

function toggleFlag(i: number) {
  if (!running || open[i]) return;
  flags[i] = !flags[i];
  sound.beep(flags[i] ? 520 : 360, 40);
  render(); updateInfo();
}

async function openAt(i: number) {
  if (!running || busy || open[i] || flags[i]) return;
  let got: { index: number; face: number }[];
  if (sdk.serverReveal) {
    busy = true;
    try { got = await sdk.reveal(size, 'flip', i); } catch { busy = false; return revealFailed(); }
    busy = false;
    if (!running) return;
  } else {
    const opened = minemeadow.openPatch(local, sdk.seed, i);
    if (!opened) return;
    got = (local.lost || local.won ? local.field!.flatMap((v, k) => (opened.includes(k) || v === minemeadow.THISTLE ? [k] : [])) : opened).map((k) => ({ index: k, face: local.field![k]! }));
  }
  if (!firstAt) firstAt = performance.now();
  opens.push(i);
  for (const g of got) { faces[g.index] = g.face; open[g.index] = true; flags[g.index] = false; }
  const lost = faces[i] === minemeadow.THISTLE;
  const won = !lost && safeOpened() === w * h - thistles;
  render(); updateInfo();
  if (lost) { sound.beep(160, 300, 'sawtooth', 0.05); live.textContent = 'Thistle! The round is over.'; finish(false); }
  else if (won) { sound.beep(660, 90, 'triangle'); setTimeout(() => sound.beep(990, 160, 'triangle'), 90); live.textContent = 'Meadow cleared!'; finish(true); }
  else { sound.beep(440, 30); live.textContent = faces[i] ? `${faces[i]} nearby` : `Opened ${got.length} patches`; sdk.score(safeOpened() * 10); }
}

function revealFailed() {
  running = false;
  clearInterval(timer);
  sdk.error('reveal_failed', 'Could not reach the server to open a patch');
  overlay.show('<h1>Connection lost</h1><p>Patches are revealed by the server, and we could not reach it. Check your connection and start again.</p>', [{ label: 'Start again', onClick: () => intro() }]);
}

function finish(won: boolean) {
  running = false;
  clearInterval(timer);
  const score = estimate(won);
  const durationMs = Math.round(performance.now() - startedAt);
  progress.record(score);
  sdk.gameOver({ score, durationMs, replay: { size, opens }, stats: { opened: safeOpened() } });
  setTimeout(() => overlay.show(`<h1>${won ? 'Meadow cleared!' : 'Thistle found'}</h1><div class="big">${score}</div><p>${safeOpened()} safe patches opened${won ? ' · time bonus included' : ''}.</p>`,
    sdk.embedded ? [] : [{ label: 'Play again', onClick: () => { sdk.seed = (Math.random() * 2 ** 32) >>> 0; intro(); } }]), 700);
}

function nav(e: KeyboardEvent, i: number) {
  const d: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -w, ArrowDown: w };
  if (e.key in d) {
    e.preventDefault();
    const j = i + d[e.key]!;
    if (j >= 0 && j < w * h && !(e.key === 'ArrowLeft' && i % w === 0) && !(e.key === 'ArrowRight' && i % w === w - 1)) buttons[j]?.focus();
  } else if (e.key === 'f' || e.key === 'F') { e.preventDefault(); toggleFlag(i); }
}

sdk.on('init', (p) => { progress.load(p.save); setMuted(p.muted); sdk.ready(['save', 'mute', 'score', 'replay', 'daily', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements', 'server-reveal']); intro(); })
  .on('restart', () => intro())
  .on('settings', (p) => { if (p.muted !== undefined) setMuted(p.muted); });
