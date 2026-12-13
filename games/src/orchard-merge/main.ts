/**
 * Orchard Merge: a DOM grid (not canvas) so every tile can be read aloud. Fruit are drawn as simple
 * procedural shapes with a level number, so they are told apart by number and size, not colour alone.
 */
import { orchard } from '@h5/games-core';
import { iconButton, modeTag, onSwipe, Overlay, Sound, Progress } from '../shared/shell';
import { H5Game } from '@h5/sdk/client';

const app = document.getElementById('app')!;
const sdk = new H5Game();
const progress = new Progress(sdk, 'orchard-merge');
const sound = new Sound();
const COLOURS = ['#000', '#c9b27a', '#8ed16f', '#f5a3c7', '#6f5bd6', '#8e3fa8', '#c9d84a', '#e2483d', '#4fbf6a', '#f2c230', '#ff9f43', '#9fd8ff', '#ffe36e'];
const style = document.createElement('style');
style.textContent = `.om{display:grid;grid-template-columns:repeat(5,1fr);grid-template-rows:repeat(5,1fr);gap:8px;padding:10px;border-radius:18px;background:#2e1f14;width:min(92vw,62vh,460px);aspect-ratio:1;margin-top:40px}
.om div{border-radius:12px;background:#4a3423;display:flex;align-items:center;justify-content:center;position:relative;font:800 clamp(11px,2.6vmin,15px) system-ui}
.om svg{width:78%;height:78%}
.om b{position:absolute;right:6px;bottom:3px;color:#fff;text-shadow:0 1px 2px #000}
.om .pop{animation:pop .18s ease-out}@keyframes pop{from{transform:scale(.6)}to{transform:scale(1)}}`;
document.head.appendChild(style);

const hud = document.createElement('div');
hud.className = 'hud';
const info = document.createElement('span');
info.className = 'pill';
const muteBtn = iconButton('Mute sound', '🔊', () => setMuted(!sound.muted));
hud.append(info, muteBtn);
const board = document.createElement('div');
board.className = 'om';
board.setAttribute('role', 'grid');
board.setAttribute('aria-label', 'Orchard, 5 by 5');
board.tabIndex = 0;
const live = document.createElement('div');
live.className = 'sr-only';
live.setAttribute('aria-live', 'polite');
app.append(hud, board, live);
const overlay = new Overlay(app);
const cells = Array.from({ length: 25 }, () => { const d = document.createElement('div'); d.setAttribute('role', 'gridcell'); board.appendChild(d); return d; });

let st = orchard.createOrchard(1);
let moves: orchard.Move[] = [];
let running = false, startedAt = 0;

function setMuted(m: boolean) { sound.muted = m; muteBtn.textContent = m ? '🔇' : '🔊'; }

function fruitSvg(level: number): string {
  const r = 18 + Math.min(level, 12) * 2.2;
  const c = COLOURS[Math.min(level, 12)]!;
  const leaf = level >= 2 ? `<path d="M50 ${50 - r} q10 -14 22 -8 q-8 12 -22 8z" fill="#3f8f3a"/>` : '';
  const shine = level >= 4 ? `<circle cx="${50 - r / 3}" cy="${50 - r / 3}" r="${r / 5}" fill="#fff8"/>` : '';
  return `<svg viewBox="0 0 100 100" aria-hidden="true">${leaf}<circle cx="50" cy="50" r="${r}" fill="${c}"/>${shine}</svg>`;
}

function render(merged: Set<number> = new Set()) {
  st.grid.forEach((v, i) => {
    const d = cells[i]!;
    d.className = merged.has(i) ? 'pop' : '';
    d.innerHTML = v ? `${fruitSvg(v)}<b>${v}</b>` : '';
    d.setAttribute('aria-label', v ? `${orchard.FRUIT[v - 1] ?? 'fruit'} (level ${v})` : 'empty');
  });
  info.textContent = `Score ${st.score} · Best: ${orchard.FRUIT[st.best - 1] ?? ''}`;
}

function intro() {
  running = false;
  overlay.show(`${modeTag(sdk.mode)}<h1>Orchard Merge</h1>${progress.summaryHtml()}<p>Slide every fruit one way. Two of the same kind merge into the next kind: seed, sprout, blossom, berry, plum, pear, apple, melon, golden melon and beyond.</p><p><small>Arrow keys, WASD or swipe. No timer.</small></p>`, [{ label: 'Plant the orchard', onClick: begin }]);
}

function begin() {
  st = orchard.createOrchard(sdk.seed);
  moves = [];
  running = true;
  startedAt = performance.now();
  overlay.hide();
  render();
  board.focus();
  sdk.start();
}

function move(m: orchard.Move) {
  if (!running) return;
  const before = st.grid.slice();
  const bestBefore = st.best;
  if (!orchard.slide(st, m)) { sound.beep(200, 40, 'square', 0.02); return; }
  moves.push(m);
  const merged = new Set(st.grid.flatMap((v, i) => (v > (before[i] ?? 0) && before[i] ? [i] : [])));
  render(merged);
  if (st.best > bestBefore) { sound.beep(520 + st.best * 40, 120, 'triangle'); live.textContent = `New fruit: ${orchard.FRUIT[st.best - 1]}!`; }
  else sound.beep(330, 25);
  sdk.score(st.score);
  if (st.over) finish();
}

function finish() {
  running = false;
  const durationMs = Math.round(performance.now() - startedAt);
  progress.record(st.score);
  sdk.gameOver({ score: st.score, durationMs, replay: { moves }, stats: { moves: st.moves, best: st.best } });
  setTimeout(() => overlay.show(`<h1>Orchard full</h1><div class="big">${st.score}</div><p>Biggest harvest: ${orchard.FRUIT[st.best - 1]} · ${st.moves} moves</p>`,
    sdk.embedded ? [] : [{ label: 'Play again', onClick: () => { sdk.seed = (Math.random() * 2 ** 32) >>> 0; intro(); } }]), 500);
}

const KEYS: Record<string, orchard.Move> = { ArrowUp: 'U', ArrowDown: 'D', ArrowLeft: 'L', ArrowRight: 'R', w: 'U', s: 'D', a: 'L', d: 'R', W: 'U', S: 'D', A: 'L', D: 'R' };
window.addEventListener('keydown', (e) => { const m = KEYS[e.key]; if (m && running) { e.preventDefault(); move(m); } });
// One move per swipe, however long the swipe is.
let swiped = false;
board.addEventListener('pointerdown', () => { swiped = false; });
onSwipe(board, (dir) => { if (!swiped) { swiped = true; move(dir); } });

sdk.on('init', (p) => { progress.load(p.save); setMuted(p.muted); sdk.ready(['save', 'mute', 'score', 'replay', 'daily', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements']); intro(); })
  .on('restart', () => intro())
  .on('settings', (p) => { if (p.muted !== undefined) setMuted(p.muted); });
