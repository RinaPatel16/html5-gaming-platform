/**
 * Number Garden: a DOM grid of real buttons (keyboard, switch and screen-reader friendly). Given flowers are
 * bold and fixed; slips are marked with a pattern as well as colour.
 */
import { numbergarden as ng } from '@h5/games-core';
import { iconButton, modeTag, Overlay, Sound, Progress } from '../shared/shell';
import { H5Game } from '@h5/sdk/client';

type Level = ng.Level;
const app = document.getElementById('app')!;
const sdk = new H5Game();
const progress = new Progress(sdk, 'number-garden');
const sound = new Sound();
const style = document.createElement('style');
style.textContent = `.ng{display:grid;grid-template-columns:repeat(9,1fr);width:min(94vw,70vh,520px);aspect-ratio:1;margin-top:44px;border:3px solid #a7d58a;border-radius:10px;overflow:hidden;background:#a7d58a;gap:1px}
.ng button{border:0;background:#1f3320;color:#e9ffe0;font:700 clamp(14px,3.6vmin,24px) system-ui;padding:0;cursor:pointer}
.ng button.g{color:#ffe58a;font-weight:900;cursor:default}
.ng button.bx{box-shadow:inset 3px 0 0 #a7d58a}.ng button.by{box-shadow:inset 0 3px 0 #a7d58a}.ng button.bx.by{box-shadow:inset 3px 3px 0 #a7d58a}
.ng button.sel{background:#3f6b33;outline:3px solid #ffd166;outline-offset:-3px}
.ng button.same{background:#2d4a2b}
.ng button.slip{color:#ff9a8a;text-decoration:underline wavy}
.pad{display:flex;gap:6px;flex-wrap:wrap;justify-content:center;margin-top:10px}.pad button{min-width:42px;min-height:42px;border-radius:10px;border:0;background:#355a2f;color:#fff;font:700 18px system-ui;cursor:pointer}`;
document.head.appendChild(style);

const hud = document.createElement('div');
hud.className = 'hud';
const info = document.createElement('span');
info.className = 'pill';
const muteBtn = iconButton('Mute sound', '🔊', () => setMuted(!sound.muted));
hud.append(info, muteBtn);
const board = document.createElement('div');
board.className = 'ng';
board.setAttribute('role', 'grid');
board.setAttribute('aria-label', 'Garden, 9 by 9');
const pad = document.createElement('div');
pad.className = 'pad';
const live = document.createElement('div');
live.className = 'sr-only';
live.setAttribute('aria-live', 'polite');
app.append(hud, board, pad, live);
const overlay = new Overlay(app);

let level: Level = 'gentle';
let start: number[] = [], grid: number[] = [];
let actions: ng.Action[] = [];
let slips = 0, sel = 0, running = false, startedAt = 0;
const cells = Array.from({ length: 81 }, (_, i) => {
  const b = document.createElement('button');
  b.setAttribute('role', 'gridcell');
  if (i % 9 === 3 || i % 9 === 6) b.classList.add('bx');
  if (Math.floor(i / 9) === 3 || Math.floor(i / 9) === 6) b.classList.add('by');
  b.addEventListener('click', () => { sel = i; render(); });
  board.appendChild(b);
  return b;
});
for (const v of [1, 2, 3, 4, 5, 6, 7, 8, 9, 0]) {
  const b = document.createElement('button');
  b.textContent = v ? String(v) : '⌫';
  b.setAttribute('aria-label', v ? `Plant ${v}` : 'Clear plot');
  b.addEventListener('click', () => put(v));
  pad.appendChild(b);
}

function setMuted(m: boolean) { sound.muted = m; muteBtn.textContent = m ? '🔇' : '🔊'; }
function render() {
  const sv = grid[sel];
  cells.forEach((b, i) => {
    const v = grid[i]!;
    b.textContent = v ? String(v) : '';
    b.classList.toggle('g', start[i]! > 0);
    b.classList.toggle('sel', i === sel);
    b.classList.toggle('same', !!sv && v === sv && i !== sel);
    const slip = v > 0 && ng.clashes(grid, i, v);
    b.classList.toggle('slip', slip && start[i] === 0);
    b.setAttribute('aria-label', `Row ${Math.floor(i / 9) + 1}, column ${(i % 9) + 1}: ${v || 'empty'}${start[i] ? ', given' : ''}${slip && !start[i] ? ', clashes' : ''}`);
    b.tabIndex = i === sel ? 0 : -1;
  });
  const left = grid.filter((v) => !v).length;
  info.textContent = `${level === 'tricky' ? 'Tricky' : 'Gentle'} · ${left} plots left · ${slips} slips`;
}

function put(v: number) {
  if (!running || start[sel]) return;
  if (grid[sel] === v) return;
  if (ng.clashes(grid, sel, v)) { slips++; sound.beep(180, 90, 'square', 0.03); live.textContent = `${v} clashes in this row, column or bed.`; }
  else if (v) sound.beep(440 + v * 30, 50, 'triangle');
  grid[sel] = v;
  actions.push([sel, v]);
  render();
  if (ng.solved(grid)) finish();
}

function intro() {
  running = false;
  overlay.show(`${modeTag(sdk.mode)}<h1>Number Garden</h1>${progress.summaryHtml()}<p>Plant 1 to 9 so every row, column and 3 by 3 bed holds each number once. No timer; fewer slips score more.</p><p><small>Arrow keys and 1–9, or tap a plot then a number.</small></p>`,
    ([['gentle', 'Gentle garden'], ['tricky', 'Tricky garden']] as [Level, string][])
      .filter(([l]) => !sdk.fixedVariant || l === sdk.fixedVariant)
      .map(([l, label]) => ({ label, onClick: () => begin(l) })));
}
function begin(l: Level) {
  level = l; progress.setPref('level', l);
  start = ng.createPuzzle(sdk.seed, l); grid = start.slice(); actions = []; slips = 0;
  sel = start.findIndex((v) => !v);
  running = true; startedAt = performance.now();
  overlay.hide(); render(); cells[sel]!.focus();
  sdk.start();
}
function finish() {
  running = false;
  const durationMs = Math.round(performance.now() - startedAt);
  const score = ng.ngScore(level, slips, actions.length);
  progress.record(score);
  sound.beep(660, 150, 'triangle'); setTimeout(() => sound.beep(990, 220, 'triangle'), 150);
  sdk.score(score);
  sdk.gameOver({ score, durationMs, replay: { level, actions }, stats: { slips } });
  overlay.show(`<h1>The garden is in bloom</h1><div class="big">${score}</div><p>${slips} slip${slips === 1 ? '' : 's'} · ${Math.round(durationMs / 60000)} min</p>`,
    sdk.embedded ? [] : [{ label: 'New garden', onClick: () => { sdk.seed = (Math.random() * 2 ** 32) >>> 0; intro(); } }]);
}

window.addEventListener('keydown', (e) => {
  if (!running) return;
  const mv: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -9, ArrowDown: 9 };
  if (e.key in mv) { e.preventDefault(); const n = sel + mv[e.key]!; if (n >= 0 && n < 81 && !(Math.abs(mv[e.key]!) === 1 && Math.floor(n / 9) !== Math.floor(sel / 9))) { sel = n; render(); cells[sel]!.focus(); } return; }
  if (/^[1-9]$/.test(e.key)) { e.preventDefault(); put(Number(e.key)); }
  if (e.key === '0' || e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); put(0); }
});

sdk.on('init', (p) => { progress.load(p.save); setMuted(p.muted); sdk.ready(['save', 'mute', 'score', 'replay', 'daily', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements']); intro(); })
  .on('restart', () => intro())
  .on('settings', (p) => { if (p.muted !== undefined) setMuted(p.muted); });
