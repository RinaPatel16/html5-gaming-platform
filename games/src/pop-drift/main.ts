/**
 * Pop Drift: a canvas board with keyboard focus and spoken group sizes. Each colour also has its own shape
 * (circle, triangle, square, diamond), so colours are never the only cue.
 */
import { popdrift as pd } from '@h5/games-core';
import { createShell, iconButton, modeTag, Progress } from '../shared/shell';

const CELL = 40;
const sh = createShell({ title: 'Pop Drift', width: pd.PD_W * CELL, height: pd.PD_H * CELL, capabilities: [], howTo: '' });
const progress = new Progress(sh.sdk, 'pop-drift');
const { sdk, ctx, overlay, sound, canvas } = sh;
const COLOURS = ['', '#ff7aa2', '#6fd3ff', '#ffd166', '#8ee07a'];
const NAMES = ['', 'pink circle', 'blue triangle', 'yellow square', 'green diamond'];
let s = pd.createDrift(1);
let taps: number[] = [];
let running = false, cursor = 0, startedAt = 0, reduced = false;
const info = document.createElement('span');
info.className = 'pill';
sh.hudLeft.appendChild(info);
const muteBtn = iconButton('Mute sound', '🔊', () => setMuted(!sound.muted));
sh.hudRight.append(muteBtn);
function setMuted(m: boolean) { sound.muted = m; muteBtn.textContent = m ? '🔇' : '🔊'; }

function shape(c: number, x: number, y: number, r: number) {
  ctx.fillStyle = COLOURS[c]!;
  ctx.beginPath();
  if (c === 1) ctx.arc(x, y, r, 0, Math.PI * 2);
  else if (c === 2) { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y + r * 0.8); ctx.lineTo(x - r, y + r * 0.8); ctx.closePath(); }
  else if (c === 3) ctx.roundRect(x - r * 0.85, y - r * 0.85, r * 1.7, r * 1.7, 5);
  else { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); }
  ctx.fill();
}
function draw() {
  ctx.fillStyle = '#141433'; ctx.fillRect(0, 0, pd.PD_W * CELL, pd.PD_H * CELL);
  const group = new Set(running ? pd.groupAt(s.grid, cursor) : []);
  s.grid.forEach((v, i) => {
    if (!v) return;
    const x = (i % pd.PD_W) * CELL + CELL / 2, y = Math.floor(i / pd.PD_W) * CELL + CELL / 2;
    if (group.size > 1 && group.has(i)) { ctx.fillStyle = '#ffffff22'; ctx.fillRect(x - CELL / 2, y - CELL / 2, CELL, CELL); }
    shape(v, x, y, CELL * 0.38);
  });
  if (running) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.strokeRect((cursor % pd.PD_W) * CELL + 2, Math.floor(cursor / pd.PD_W) * CELL + 2, CELL - 4, CELL - 4); }
  info.textContent = `Score ${s.score} · ${s.grid.filter(Boolean).length} bubbles`;
}
function describe() {
  const v = s.grid[cursor]!;
  const n = v ? pd.groupAt(s.grid, cursor).length : 0;
  sh.announce(v ? `${NAMES[v]}, group of ${n}${n > 1 ? `, worth ${(n - 1) * (n - 1) * 5}` : ''}` : 'empty');
}
function tap(i: number) {
  if (!running) return;
  const n = pd.pop(s, i);
  if (!n) { sound.beep(160, 40, 'square', 0.02); return; }
  taps.push(i);
  sound.beep(300 + Math.min(n, 20) * 30, reduced ? 40 : 90, 'triangle');
  sdk.score(s.score);
  if (!s.grid[cursor]) cursor = Math.max(0, s.grid.findIndex(Boolean));
  draw(); describe();
  if (s.over) finish();
}
function intro() {
  running = false; draw();
  overlay.show(`${modeTag(sdk.mode)}<h1>Pop Drift</h1>${progress.summaryHtml()}<p>Pop groups of two or more matching bubbles. Bigger groups score far more; clear the whole board for a 1000 bonus.</p><p><small>Tap a group, or use the arrow keys and Enter.</small></p>`, [{ label: 'Play', onClick: begin }]);
}
function begin() {
  s = pd.createDrift(sdk.seed); taps = []; cursor = pd.at(0, pd.PD_H - 1);
  running = true; startedAt = performance.now();
  overlay.hide(); canvas.focus(); draw(); sdk.start();
}
function finish() {
  running = false;
  const durationMs = Math.round(performance.now() - startedAt);
  const left = s.grid.filter(Boolean).length;
  progress.record(s.score);
  sdk.gameOver({ score: s.score, durationMs, replay: { taps }, stats: { left } });
  setTimeout(() => overlay.show(`<h1>${left ? 'No more groups' : 'Board cleared!'}</h1><div class="big">${s.score}</div><p>${left} bubble${left === 1 ? '' : 's'} left</p>`,
    sdk.embedded ? [] : [{ label: 'Play again', onClick: () => { sdk.seed = (Math.random() * 2 ** 32) >>> 0; intro(); } }]), 400);
}
canvas.addEventListener('click', (e) => {
  const r = canvas.getBoundingClientRect();
  const x = Math.floor(((e.clientX - r.left) / r.width) * pd.PD_W), y = Math.floor(((e.clientY - r.top) / r.height) * pd.PD_H);
  cursor = pd.at(x, y); tap(cursor);
});
window.addEventListener('keydown', (e) => {
  if (!running) return;
  const mv: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (e.key in mv) {
    e.preventDefault();
    const [dx, dy] = mv[e.key]!; const x = Math.min(pd.PD_W - 1, Math.max(0, (cursor % pd.PD_W) + dx)), y = Math.min(pd.PD_H - 1, Math.max(0, Math.floor(cursor / pd.PD_W) + dy));
    cursor = pd.at(x, y); draw(); describe();
  } else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tap(cursor); }
});
sdk.on('init', (p) => { progress.load(p.save); reduced = p.reducedMotion; setMuted(p.muted); sdk.ready(['save', 'mute', 'score', 'replay', 'daily', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements', 'screenshot']); intro(); })
  .on('restart', () => intro())
  .on('settings', (p) => { if (p.muted !== undefined) setMuted(p.muted); if (p.reducedMotion !== undefined) reduced = p.reducedMotion; });
