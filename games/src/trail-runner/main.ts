/**
 * Trail Runner: fixed 60 Hz steps; the only input is a jump on a given step, recorded for the server replay.
 */
import { trailrunner as tr } from '@h5/games-core';
import { createShell, iconButton, modeTag, onHidden, Progress } from '../shared/shell';

const W = 720, H = 300, GROUND_Y = 230;
const sh = createShell({ title: 'Trail Runner', width: W, height: H, capabilities: [], howTo: '' });
const progress = new Progress(sh.sdk, 'trail-runner');
const { sdk, ctx, overlay, sound, canvas } = sh;
let s = tr.createRun(1);
let jumps: number[] = [];
let want = false, running = false, paused = false, acc = 0, last = 0, startedAt = 0, pausedMs = 0, pauseStart = 0, reduced = false;
const info = document.createElement('span');
info.className = 'pill';
sh.hudLeft.appendChild(info);
const muteBtn = iconButton('Mute sound', '🔊', () => setMuted(!sound.muted));
const pauseBtn = iconButton('Pause', '❚❚', () => togglePause());
sh.hudRight.append(muteBtn, pauseBtn);
function setMuted(m: boolean) { sound.muted = m; muteBtn.textContent = m ? '🔇' : '🔊'; }

function draw() {
  const cam = s.x - 60;
  const sky = ctx.createLinearGradient(0, 0, 0, H); sky.addColorStop(0, '#2b1f4a'); sky.addColorStop(1, '#f08a5d');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
  // Far hills drift slower (none when reduced motion is on).
  ctx.fillStyle = '#5b3f6e';
  const off = reduced ? 0 : (cam * 0.3) % 240;
  for (let x = -off - 240; x < W + 240; x += 240) { ctx.beginPath(); ctx.ellipse(x + 120, GROUND_Y + 10, 150, 70, 0, Math.PI, 0); ctx.fill(); }
  ctx.fillStyle = '#3d6b3a'; ctx.fillRect(0, GROUND_Y, W, H - GROUND_Y);
  for (const o of s.obstacles) {
    const x = o.x - cam;
    if (x > W || x + o.w < 0) continue;
    if (o.kind === 'gap') { ctx.fillStyle = '#1a1030'; ctx.fillRect(x, GROUND_Y, o.w, H - GROUND_Y); }
    else { ctx.fillStyle = '#8a8f9c'; ctx.beginPath(); ctx.moveTo(x, GROUND_Y); ctx.lineTo(x + o.w * 0.3, GROUND_Y - 34); ctx.lineTo(x + o.w * 0.8, GROUND_Y - 30); ctx.lineTo(x + o.w, GROUND_Y); ctx.fill(); }
  }
  const rx = s.x + tr.RUNNER.left - cam, ry = GROUND_Y - s.y - tr.RUNNER.height;
  ctx.fillStyle = '#ffd166'; ctx.fillRect(rx, ry, tr.RUNNER.width, tr.RUNNER.height);
  ctx.fillStyle = '#1a1030'; ctx.fillRect(rx + 15, ry + 8, 4, 4);
  info.textContent = `Score ${tr.runScore(s)}`;
}
function loop(now: number) {
  if (!running || paused) return;
  acc += Math.min(100, now - last); last = now;
  while (acc >= tr.TR_DT * 1000 && s.alive) {
    acc -= tr.TR_DT * 1000;
    const grounded = s.y === tr.TR_GROUND && s.vy === 0;
    const j = want && grounded;
    if (j) { jumps.push(s.step); want = false; sound.beep(520, 60, 'triangle'); }
    tr.stepRun(s, j);
    if (s.step % 60 === 0) sdk.score(tr.runScore(s));
  }
  draw();
  if (!s.alive) return finish();
  requestAnimationFrame(loop);
}
function intro() {
  running = false; draw();
  overlay.show(`${modeTag(sdk.mode)}<h1>Trail Runner</h1>${progress.summaryHtml()}<p>Jump the rocks and leap the gaps. The trail speeds up the further you go.</p><p><small>Space, Up or tap to jump. P pauses.</small></p>`, [{ label: 'Run', onClick: begin }]);
}
function begin() {
  s = tr.createRun(sdk.seed); jumps = []; want = false; acc = 0; pausedMs = 0; paused = false; running = true;
  overlay.hide(); canvas.focus();
  startedAt = last = performance.now(); sdk.start(); requestAnimationFrame(loop);
}
function finish() {
  running = false;
  const score = tr.runScore(s);
  const durationMs = Math.round(performance.now() - startedAt - pausedMs);
  sound.beep(140, 300, 'sawtooth', 0.05);
  progress.record(score);
  sdk.gameOver({ score, durationMs, replay: { jumps }, stats: { distance: score } });
  overlay.show(`<h1>Tumble!</h1><div class="big">${score}</div>`, sdk.embedded ? [] : [{ label: 'Run again', onClick: () => { sdk.seed = (Math.random() * 2 ** 32) >>> 0; intro(); } }]);
}
function togglePause(force?: boolean) {
  if (!running) return;
  const next = force ?? !paused;
  if (next === paused) return;
  paused = next;
  if (paused) { pauseStart = performance.now(); sdk.paused(); overlay.show('<h1>Paused</h1>', [{ label: 'Resume', onClick: () => togglePause(false) }]); }
  else { pausedMs += performance.now() - pauseStart; last = performance.now(); sdk.resumed(); overlay.hide(); canvas.focus(); requestAnimationFrame(loop); }
}
const jump = () => { if (running && !paused) want = true; };
window.addEventListener('keydown', (e) => {
  if (e.key === ' ' || e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') { if (running) { e.preventDefault(); jump(); } return; }
  if (e.key === 'p' || e.key === 'P' || e.key === 'Escape') { if (running) { e.preventDefault(); togglePause(); } }
});
canvas.addEventListener('pointerdown', jump);
onHidden(() => togglePause(true));
sdk.on('init', (p) => { progress.load(p.save); reduced = p.reducedMotion; setMuted(p.muted); sdk.ready(['save', 'pause', 'mute', 'score', 'replay', 'daily', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements', 'screenshot']); intro(); })
  .on('restart', () => intro())
  .on('pause', () => togglePause(true))
  .on('resume', () => togglePause(false))
  .on('settings', (p) => { if (p.muted !== undefined) setMuted(p.muted); if (p.reducedMotion !== undefined) reduced = p.reducedMotion; });
