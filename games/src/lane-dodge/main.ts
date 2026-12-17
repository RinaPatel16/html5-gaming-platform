/**
 * Lane Dodge: fixed 60 Hz steps; lane changes are recorded with their step for the server replay.
 * Cars have a stripe pattern as well as colour; the player's car is a bright outlined shape.
 */
import { lanedodge as ld } from '@h5/games-core';
import { createShell, iconButton, modeTag, onHidden, Progress } from '../shared/shell';

const W = 330, H = 560, LANE_W = W / ld.LD_LANES, PLAYER_Y = H - 120, PX_PER_UNIT = 1;
const sh = createShell({ title: 'Lane Dodge', width: W, height: H, capabilities: [], howTo: '' });
const progress = new Progress(sh.sdk, 'lane-dodge');
const { sdk, ctx, overlay, sound, canvas } = sh;
let s = ld.createRoad(1);
let moves: [number, -1 | 1][] = [];
let queued: -1 | 0 | 1 = 0;
let running = false, paused = false, acc = 0, last = 0, startedAt = 0, pausedMs = 0, pauseStart = 0, reduced = false;
const info = document.createElement('span');
info.className = 'pill';
sh.hudLeft.appendChild(info);
const muteBtn = iconButton('Mute sound', '🔊', () => setMuted(!sound.muted));
const pauseBtn = iconButton('Pause', '❚❚', () => togglePause());
sh.hudRight.append(muteBtn, pauseBtn);
function setMuted(m: boolean) { sound.muted = m; muteBtn.textContent = m ? '🔇' : '🔊'; }

function car(lane: number, y: number, len: number, fill: string, player = false) {
  const x = lane * LANE_W + 16, w = LANE_W - 32;
  ctx.fillStyle = fill; ctx.beginPath(); ctx.roundRect(x, y, w, len, 10); ctx.fill();
  if (player) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.stroke(); }
  else { ctx.fillStyle = '#0006'; ctx.fillRect(x + w / 2 - 4, y + 6, 8, len - 12); }
}
function draw() {
  ctx.fillStyle = '#2a2d36'; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#ffffff55'; ctx.lineWidth = 4; ctx.setLineDash([26, 22]);
  ctx.lineDashOffset = reduced ? 0 : -(s.dist % 48);
  for (let l = 1; l < ld.LD_LANES; l++) { ctx.beginPath(); ctx.moveTo(l * LANE_W, 0); ctx.lineTo(l * LANE_W, H); ctx.stroke(); }
  ctx.setLineDash([]);
  // Distances ahead of the player's front bumper map to screen y above PLAYER_Y.
  for (const c of s.cars) {
    const top = PLAYER_Y - (c.y + c.len - s.dist) * PX_PER_UNIT;
    if (top > H || top + c.len < 0) continue;
    car(c.lane, top, c.len, ['#ff7a7a', '#7ab8ff', '#b28cff'][c.lane % 3]!);
  }
  car(s.lane, PLAYER_Y, ld.PLAYER_LEN, '#ffd166', true);
  info.textContent = `Score ${ld.roadScore(s)}`;
}
function loop(now: number) {
  if (!running || paused) return;
  acc += Math.min(100, now - last); last = now;
  while (acc >= ld.LD_DT * 1000 && s.alive) {
    acc -= ld.LD_DT * 1000;
    const mv = queued; queued = 0;
    if (mv && s.lane + mv >= 0 && s.lane + mv < ld.LD_LANES) { moves.push([s.step, mv]); sound.beep(420, 30, 'triangle', 0.03); ld.stepRoad(s, mv); }
    else ld.stepRoad(s, 0);
    if (s.step % 60 === 0) sdk.score(ld.roadScore(s));
  }
  draw();
  if (!s.alive) return finish();
  requestAnimationFrame(loop);
}
function intro() {
  running = false; draw();
  overlay.show(`${modeTag(sdk.mode)}<h1>Lane Dodge</h1>${progress.summaryHtml()}<p>Swap lanes to dodge the traffic. There is always one free lane in every row. The road keeps speeding up.</p><p><small>Left/Right, A/D, or tap the left or right side. P pauses.</small></p>`, [{ label: 'Drive', onClick: begin }]);
}
function begin() {
  s = ld.createRoad(sdk.seed); moves = []; queued = 0; acc = 0; pausedMs = 0; paused = false; running = true;
  overlay.hide(); canvas.focus();
  startedAt = last = performance.now(); sdk.start(); requestAnimationFrame(loop);
}
function finish() {
  running = false;
  const score = ld.roadScore(s);
  const durationMs = Math.round(performance.now() - startedAt - pausedMs);
  sound.beep(120, 300, 'sawtooth', 0.05);
  progress.record(score);
  sdk.gameOver({ score, durationMs, replay: { moves }, stats: { seconds: Math.floor(s.step / 60) } });
  overlay.show(`<h1>Bump!</h1><div class="big">${score}</div><p>${Math.floor(s.step / 60)} seconds on the road</p>`, sdk.embedded ? [] : [{ label: 'Drive again', onClick: () => { sdk.seed = (Math.random() * 2 ** 32) >>> 0; intro(); } }]);
}
function togglePause(force?: boolean) {
  if (!running) return;
  const next = force ?? !paused;
  if (next === paused) return;
  paused = next;
  if (paused) { pauseStart = performance.now(); sdk.paused(); overlay.show('<h1>Paused</h1>', [{ label: 'Resume', onClick: () => togglePause(false) }]); }
  else { pausedMs += performance.now() - pauseStart; last = performance.now(); sdk.resumed(); overlay.hide(); canvas.focus(); requestAnimationFrame(loop); }
}
const steer = (d: -1 | 1) => { if (running && !paused) queued = d; };
window.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') { if (running) { e.preventDefault(); steer(-1); } return; }
  if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') { if (running) { e.preventDefault(); steer(1); } return; }
  if (e.key === 'p' || e.key === 'P' || e.key === 'Escape' || e.key === ' ') { if (running) { e.preventDefault(); togglePause(); } }
});
canvas.addEventListener('pointerup', (e) => { const r = canvas.getBoundingClientRect(); steer(e.clientX - r.left < r.width / 2 ? -1 : 1); });
onHidden(() => togglePause(true));
sdk.on('init', (p) => { progress.load(p.save); reduced = p.reducedMotion; setMuted(p.muted); sdk.ready(['save', 'pause', 'mute', 'score', 'replay', 'daily', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements', 'screenshot']); intro(); })
  .on('restart', () => intro())
  .on('pause', () => togglePause(true))
  .on('resume', () => togglePause(false))
  .on('settings', (p) => { if (p.muted !== undefined) setMuted(p.muted); if (p.reducedMotion !== undefined) reduced = p.reducedMotion; });
