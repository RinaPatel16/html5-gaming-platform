import { glowworm } from '@h5/games-core';
import { createShell, iconButton, modeTag, onHidden, onSwipe, Progress } from '../shared/shell';

type Dir = glowworm.Dir;
const CELL = 24;
const W = glowworm.GLOWWORM_DEFAULT.width * CELL;
const H = glowworm.GLOWWORM_DEFAULT.height * CELL;

const sh = createShell({ title: 'Glowworm', width: W, height: H, capabilities: [], howTo: '' });
const progress = new Progress(sh.sdk, 'glowworm');
const { sdk, ctx, overlay, sound } = sh;

let state = glowworm.createGlowworm(1);
let turns: [number, Dir][] = [];
let queue: Dir[] = [];
let running = false, paused = false, acc = 0, last = 0, startedAt = 0, pausedMs = 0, pauseStart = 0;
let reduced = false;
// Ghost (SOC-011): the challenger's verified run on the same seed, replayed on its own clock.
let ghost: glowworm.GlowwormState | null = null;
let ghostTurns = new Map<number, Dir>();
let ghostTicks = 0, ghostAcc = 0, ghostName = '';

const scoreEl = document.createElement('span');
scoreEl.className = 'pill';
sh.hudLeft.appendChild(scoreEl);
const pauseBtn = iconButton('Pause', '❚❚', () => togglePause());
const muteBtn = iconButton('Mute sound', '🔊', () => setMuted(!sound.muted));
sh.hudRight.append(muteBtn, pauseBtn);

function setMuted(m: boolean) { sound.muted = m; muteBtn.textContent = m ? '🔇' : '🔊'; muteBtn.setAttribute('aria-label', m ? 'Unmute sound' : 'Mute sound'); }

function hud() { scoreEl.textContent = `Score ${state.score} · Orbs ${state.orbs}${ghost ? ` · ${ghostName}: ${ghost.score}` : ''}`; }

function setupGhost() {
  const g = sdk.ghost?.replay as glowworm.GlowwormReplay | undefined;
  if (!g || !Array.isArray(g.turns) || !Number.isInteger(g.ticks)) { ghost = null; return; }
  ghost = glowworm.createGlowworm(sdk.seed);
  ghostTurns = new Map(g.turns.filter((t) => Number.isInteger(t[0]) && glowworm.isDir(t[1])).map((t) => [t[0], t[1]]));
  ghostTicks = Math.min(g.ticks, glowworm.GLOWWORM_MAX_TICKS); ghostAcc = 0; ghostName = (sdk.ghost?.name ?? 'Ghost').slice(0, 20);
}

function intro() {
  overlay.show(`${modeTag(sdk.mode)}<h1>Glowworm</h1>${progress.summaryHtml()}<p>Eat light orbs to grow. Don't hit the walls or your own tail. Every fifth orb makes a bonus spark appear for a short time.</p><p><small>Arrow keys / WASD or swipe. P or Space pauses.</small></p>`,
    [{ label: 'Play', onClick: begin }]);
}

function begin() {
  state = glowworm.createGlowworm(sdk.seed);
  turns = []; queue = []; acc = 0; pausedMs = 0; paused = false;
  setupGhost();
  if (ghost) sh.announce(`Racing ${ghostName}'s ghost.`);
  running = true;
  overlay.hide();
  sh.canvas.focus();
  startedAt = last = performance.now();
  sdk.start();
  hud();
  requestAnimationFrame(loop);
}

function finish() {
  running = false;
  sound.beep(140, 300, 'sawtooth');
  const durationMs = Math.round(performance.now() - startedAt - pausedMs);
  progress.record(state.score);
  sdk.gameOver({ score: state.score, durationMs, replay: { turns, ticks: state.tick }, stats: { orbs: state.orbs } });
  sh.announce(`Game over. Score ${state.score}.`);
  overlay.show(`<h1>Game over</h1><div class="big">${state.score}</div><p>${state.orbs} orbs · ${(durationMs / 1000).toFixed(0)} s</p>${sdk.embedded ? '<p><small>Your result is being checked…</small></p>' : ''}`,
    sdk.embedded ? [] : [{ label: 'Play again', onClick: () => { sdk.seed = (Math.random() * 2 ** 32) >>> 0; begin(); } }]);
}

function togglePause(force?: boolean) {
  if (!running) return;
  const next = force ?? !paused;
  if (next === paused) return;
  paused = next;
  if (paused) {
    pauseStart = performance.now();
    sdk.paused();
    overlay.show('<h1>Paused</h1>', [{ label: 'Resume', onClick: () => togglePause(false) }]);
  } else {
    pausedMs += performance.now() - pauseStart;
    last = performance.now();
    sdk.resumed();
    overlay.hide();
    sh.canvas.focus();
    requestAnimationFrame(loop);
  }
}

function enqueue(d: Dir) {
  if (!running || paused) return;
  if (queue.length < 2) queue.push(d);
}

function loop(now: number) {
  if (!running || paused) return;
  const dt = now - last;
  acc += dt;
  last = now;
  if (ghost) {
    ghostAcc += dt;
    let gi = glowworm.glowwormTickMs(ghost.orbs);
    while (ghost.alive && ghost.tick < ghostTicks && ghostAcc >= gi) { ghostAcc -= gi; const before = ghost.score; glowworm.stepGlowworm(ghost, ghostTurns.get(ghost.tick)); if (ghost.score !== before) hud(); gi = glowworm.glowwormTickMs(ghost.orbs); }
  }
  let interval = glowworm.glowwormTickMs(state.orbs);
  while (acc >= interval && state.alive) {
    acc -= interval;
    const turn = queue.shift();
    const before = { dir: state.dir, score: state.score };
    glowworm.stepGlowworm(state, turn);
    if (turn && state.dir !== before.dir) turns.push([state.tick - 1, turn]);
    if (state.score > before.score) {
      sound.beep(state.score - before.score >= 30 ? 880 : 520, 90, 'triangle');
      sdk.score(state.score);
      hud();
    }
    interval = glowworm.glowwormTickMs(state.orbs);
  }
  draw(now);
  if (!state.alive) { finish(); return; }
  requestAnimationFrame(loop);
}

function draw(now: number) {
  ctx.fillStyle = '#0b1020';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#ffffff08';
  for (let x = 0; x < W; x += CELL) for (let y = (x / CELL) % 2 ? CELL : 0; y < H; y += CELL * 2) ctx.fillRect(x, y, CELL, CELL);
  const pulse = reduced ? 0 : Math.sin(now / 180) * 2;
  // Orb
  glow('#ffd166', 16);
  circle(state.orb.x, state.orb.y, CELL * 0.3 + pulse, '#ffd166');
  if (state.bonus) {
    glow('#7cf3ff', 22);
    const alpha = Math.min(1, state.bonus.ttl / 10);
    ctx.globalAlpha = alpha;
    star(state.bonus.p.x, state.bonus.p.y, '#7cf3ff');
    ctx.globalAlpha = 1;
  }
  // Ghost: a faint outline of the challenger's worm, drawn under the player's
  if (ghost && ghost.alive && ghost.tick < ghostTicks) {
    ctx.globalAlpha = 0.35; ctx.shadowBlur = 0; ctx.fillStyle = '#c9b8ff';
    ghost.body.forEach((p) => roundRect(p.x * CELL + 5, p.y * CELL + 5, CELL - 10, CELL - 10, 6));
    ctx.globalAlpha = 1;
  }
  // Body: gradient from bright head to dim tail
  const n = state.body.length;
  state.body.forEach((p, i) => {
    const t = 1 - i / Math.max(1, n);
    glow('#9dff8a', i === 0 ? 18 : 6);
    ctx.fillStyle = `hsl(${105 + (1 - t) * 40}, 90%, ${45 + t * 25}%)`;
    const pad = i === 0 ? 2 : 4;
    roundRect(p.x * CELL + pad, p.y * CELL + pad, CELL - pad * 2, CELL - pad * 2, 7);
  });
  ctx.shadowBlur = 0;
  // Eyes on head
  const h = state.body[0]!;
  ctx.fillStyle = '#0b1020';
  const ex = state.dir === 'L' ? -4 : state.dir === 'R' ? 4 : 0, ey = state.dir === 'U' ? -4 : state.dir === 'D' ? 4 : 0;
  ctx.beginPath(); ctx.arc(h.x * CELL + CELL / 2 + ex - (ey ? 4 : 0), h.y * CELL + CELL / 2 + ey - (ex ? 4 : 0), 2.5, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.arc(h.x * CELL + CELL / 2 + ex + (ey ? 4 : 0), h.y * CELL + CELL / 2 + ey + (ex ? 4 : 0), 2.5, 0, 7); ctx.fill();
}

function glow(c: string, b: number) { ctx.shadowColor = c; ctx.shadowBlur = reduced ? 0 : b; }
function circle(x: number, y: number, r: number, c: string) { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x * CELL + CELL / 2, y * CELL + CELL / 2, r, 0, Math.PI * 2); ctx.fill(); }
function roundRect(x: number, y: number, w: number, h: number, r: number) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill(); }
function star(x: number, y: number, c: string) {
  ctx.fillStyle = c; ctx.beginPath();
  const cx = x * CELL + CELL / 2, cy = y * CELL + CELL / 2;
  for (let i = 0; i < 10; i++) { const r = i % 2 ? 4 : 10, a = (i * Math.PI) / 5 - Math.PI / 2; ctx.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a)); }
  ctx.closePath(); ctx.fill();
}

const KEYS: Record<string, Dir> = { ArrowUp: 'U', ArrowDown: 'D', ArrowLeft: 'L', ArrowRight: 'R', w: 'U', s: 'D', a: 'L', d: 'R', W: 'U', S: 'D', A: 'L', D: 'R' };
window.addEventListener('keydown', (e) => {
  const d = KEYS[e.key];
  if (d) { e.preventDefault(); enqueue(d); return; }
  if (e.key === 'p' || e.key === 'P' || e.key === ' ' || e.key === 'Escape') { if (running) { e.preventDefault(); togglePause(); } }
});
onSwipe(sh.canvas, enqueue);
onHidden(() => togglePause(true));

sdk.on('init', (p) => { progress.load(p.save); reduced = p.reducedMotion; setMuted(p.muted); sdk.ready(['save', 'pause', 'mute', 'score', 'replay', 'daily', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements', 'ghost', 'screenshot']); draw(0); intro(); })
  .on('restart', () => { running = false; intro(); })
  .on('pause', () => togglePause(true))
  .on('resume', () => togglePause(false))
  .on('settings', (p) => { if (p.muted !== undefined) setMuted(p.muted); if (p.reducedMotion !== undefined) reduced = p.reducedMotion; });
