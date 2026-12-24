import { creations, prismbreaker as pb } from '@h5/games-core';
import { createShell, esc, iconButton, modeTag, onHidden, Progress } from '../shared/shell';

const sh = createShell({ title: 'Prism Breaker', width: pb.PB_W, height: pb.PB_H, capabilities: [], howTo: '' });
const progress = new Progress(sh.sdk, 'prism-breaker');
const { sdk, ctx, overlay, sound, canvas } = sh;

let s = pb.createPB(0);
let startLevel = 1;
let levelsCleared = 0, running = false, paused = false, acc = 0, last = 0, startedAt = 0, pausedMs = 0, pauseStart = 0;
let target = pb.PB_W / 2, keyDir = 0, reduced = false;
const sparks: { x: number; y: number; vx: number; vy: number; life: number; c: string }[] = [];

const info = document.createElement('span');
info.className = 'pill';
sh.hudLeft.appendChild(info);
const muteBtn = iconButton('Mute sound', '🔊', () => setMuted(!sound.muted));
const pauseBtn = iconButton('Pause', '❚❚', () => togglePause());
sh.hudRight.append(muteBtn, pauseBtn);
function setMuted(m: boolean) { sound.muted = m; muteBtn.textContent = m ? '🔇' : '🔊'; }
function hud() { info.textContent = `Score ${s.score} · Level ${s.level + 1} · ${'♥'.repeat(Math.max(0, s.lives))}`; }

/** Highest level this player has reached (PLY-028). Deep links can start practice runs at any level up to it. */
const reached = () => Math.max(1, Number(progress.data.prefs.reached ?? '1') || 1);
/** A deep-linked level is eligible only in practice (scores stay comparable) and only once the player has reached it. */
const eligibleStart = () => (sdk.mode === 'practice' && sdk.startLevel && sdk.startLevel > 1 && sdk.startLevel <= reached() ? sdk.startLevel : 1);

/** A player-made level (STU-011): checked again here, played once, never ranked. */
function customRows(): string[] | undefined {
  const c = sdk.creation;
  if (!c || c.kind !== 'level') return undefined;
  const v = creations.checkLevel(c.config);
  return v.ok ? v.value.rows : undefined;
}

function intro() {
  running = false;
  draw();
  const rows = customRows();
  if (sdk.creation && sdk.creation.kind === 'level') {
    if (!rows) { overlay.show('<h1>Prism Breaker</h1><p>This level could not be loaded.</p>', []); return; }
    overlay.show(`<p class="tag">Player-made level</p><h1>${esc(sdk.creation.title)}</h1><p>Made by ${esc(sdk.creation.author)}. Break every brick to clear it.</p><p><small>Mouse/touch or ←/→ to move. Space or tap to launch. P pauses.</small></p>`,
      [{ label: 'Play', onClick: () => begin(1) }]);
    return;
  }
  const start = eligibleStart();
  const note = sdk.startLevel && sdk.startLevel > 1 && start === 1 ? `<p><small>Level ${sdk.startLevel} opens in practice once you have reached it.</small></p>` : '';
  const skinTag = sdk.skin ? `<p class="tag" data-skin>${esc(sdk.skin.label)} edition</p>` : '';
  overlay.show(`${modeTag(sdk.mode)}${skinTag}<h1>Prism Breaker</h1>${progress.summaryHtml()}<p>Keep the light ball in play and break every brick. Prism bricks are worth 50. Darker bricks need extra hits.</p><p><small>Mouse/touch or ←/→ to move. Space or tap to launch. P pauses.</small></p>${note}`,
    start > 1 ? [{ label: `Start at level ${start}`, onClick: () => begin(start) }, { label: 'Start at level 1', onClick: () => begin(1) }] : [{ label: 'Play', onClick: () => begin(1) }]);
}

function begin(level = 1) {
  startLevel = level;
  s = pb.createPB(level - 1, 0, 3, customRows());
  levelsCleared = 0; acc = 0; pausedMs = 0; paused = false; running = true;
  overlay.hide();
  canvas.focus();
  startedAt = last = performance.now();
  sdk.start();
  hud();
  requestAnimationFrame(loop);
}

function loop(now: number) {
  if (!running || paused) return;
  acc += Math.min(100, now - last);
  last = now;
  if (keyDir) target = Math.max(0, Math.min(pb.PB_W, s.paddleX + keyDir * 9 * sdk.sensitivity)); // PLY-011 sensitivity
  while (acc >= pb.PB_DT * 1000) {
    acc -= pb.PB_DT * 1000;
    const before = { score: s.score, lives: s.lives, alive: s.bricks.filter((b) => b.hp > 0).length };
    const bx = s.ball.x, by = s.ball.y;
    pb.stepPB(s, target);
    if (s.score > before.score) {
      sound.beep(s.score - before.score >= 50 ? 1040 : 520 + (s.score % 7) * 40, 50, 'triangle');
      if (!reduced) for (let i = 0; i < 8; i++) sparks.push({ x: bx, y: by, vx: (Math.random() - 0.5) * 240, vy: (Math.random() - 0.5) * 240, life: 0.5, c: s.score - before.score >= 50 ? '#7cf3ff' : '#ffd166' });
      sdk.score(s.score);
    }
    if (s.lives < before.lives) { sound.beep(110, 260, 'sawtooth', 0.05); sh.announce(`Life lost. ${s.lives} left.`); }
    if (s.won) {
      levelsCleared++;
      const now = s.level + 2; // the level the player moves on to
      if (!customRows() && now > reached()) progress.setPref('reached', String(now));
      sdk.levelComplete(s.level + 1, s.score);
      sound.beep(784, 150, 'triangle'); setTimeout(() => sound.beep(1046, 220, 'triangle'), 150);
      sh.announce(`Level ${levelsCleared} cleared.`);
      if (customRows()) { s.over = true; break; } // a player-made level is one level
      s = pb.createPB(s.level + 1, s.score, s.lives);
    }
    if (s.over) break;
  }
  for (const p of sparks) { p.x += p.vx / 60; p.y += p.vy / 60; p.life -= 1 / 60; }
  for (let i = sparks.length - 1; i >= 0; i--) if (sparks[i]!.life <= 0) sparks.splice(i, 1);
  hud();
  draw();
  if (s.over) return finish();
  requestAnimationFrame(loop);
}

function finish() {
  running = false;
  const durationMs = Math.round(performance.now() - startedAt - pausedMs);
  const custom = !!customRows();
  if (!custom) progress.record(s.score); // player-made levels don't count towards your bests
  sdk.gameOver({ score: s.score, durationMs, replay: { levelsCleared, ...(startLevel > 1 ? { startLevel } : {}) }, stats: { levelsCleared } });
  overlay.show(custom ? `<h1>${levelsCleared ? 'Level cleared!' : 'Out of light'}</h1><div class="big">${s.score}</div><p>${esc(sdk.creation!.title)} by ${esc(sdk.creation!.author)}</p>` : `<h1>Out of light</h1><div class="big">${s.score}</div><p>Levels cleared: ${levelsCleared}</p>`,
    sdk.embedded ? [] : [{ label: 'Play again', onClick: () => begin(1) }]);
}

function togglePause(force?: boolean) {
  if (!running) return;
  const next = force ?? !paused;
  if (next === paused) return;
  paused = next;
  if (paused) { pauseStart = performance.now(); sdk.paused(); overlay.show('<h1>Paused</h1>', [{ label: 'Resume', onClick: () => togglePause(false) }]); }
  else { pausedMs += performance.now() - pauseStart; last = performance.now(); sdk.resumed(); overlay.hide(); canvas.focus(); requestAnimationFrame(loop); }
}

function draw() {
  const g = ctx.createLinearGradient(0, 0, 0, pb.PB_H);
  g.addColorStop(0, '#120d2e'); g.addColorStop(1, '#05040f');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, pb.PB_W, pb.PB_H);
  for (const b of s.bricks) {
    if (b.hp <= 0) continue;
    if (b.prism) {
      const pg = ctx.createLinearGradient(b.x, b.y, b.x + b.w, b.y + b.h);
      ['#ff7aa2', '#ffd166', '#8ef58a', '#7cf3ff', '#b69cff'].forEach((c, i) => pg.addColorStop(i / 4, c));
      ctx.fillStyle = pg;
    } else ctx.fillStyle = ['#000', '#5f7cff', '#8a5cff', '#c04cff'][Math.min(3, b.hp)]!;
    ctx.beginPath(); ctx.roundRect(b.x, b.y, b.w, b.h, 6); ctx.fill();
    if (!b.prism && b.hp > 1) { ctx.fillStyle = '#ffffffaa'; ctx.font = '700 13px system-ui'; ctx.textAlign = 'center'; ctx.fillText(String(b.hp), b.x + b.w / 2, b.y + b.h / 2 + 5); }
  }
  ctx.fillStyle = sdk.skin?.primary ?? '#f4f1ff'; // CMP-004: a partner skin recolours the paddle and ball only
  ctx.beginPath(); ctx.roundRect(s.paddleX - s.paddleW / 2, pb.PB_PADDLE_Y, s.paddleW, 12, 6); ctx.fill();
  ctx.shadowColor = sdk.skin?.accent ?? '#ffffff'; ctx.shadowBlur = reduced ? 0 : 14;
  ctx.beginPath(); ctx.arc(s.ball.x, s.ball.y, pb.PB_BALL_R, 0, Math.PI * 2); ctx.fill();
  ctx.shadowBlur = 0;
  for (const p of sparks) { ctx.globalAlpha = Math.max(0, p.life * 2); ctx.fillStyle = p.c; ctx.fillRect(p.x, p.y, 3, 3); }
  ctx.globalAlpha = 1;
  if (running && !s.launched) { ctx.fillStyle = '#ffffffb0'; ctx.font = '600 16px system-ui'; ctx.textAlign = 'center'; ctx.fillText('Space / tap to launch', pb.PB_W / 2, pb.PB_PADDLE_Y - 40); }
}

function toLocalX(clientX: number) { const r = canvas.getBoundingClientRect(); return ((clientX - r.left) / r.width) * pb.PB_W; }
canvas.addEventListener('pointermove', (e) => { target = toLocalX(e.clientX); });
canvas.addEventListener('pointerdown', (e) => { target = toLocalX(e.clientX); if (running && !paused) pb.launch(s); });
window.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'a') { keyDir = -1; e.preventDefault(); }
  else if (e.key === 'ArrowRight' || e.key === 'd') { keyDir = 1; e.preventDefault(); }
  else if (e.key === ' ' && running && !paused) { e.preventDefault(); pb.launch(s); }
  else if (e.key === 'p' || e.key === 'P' || e.key === 'Escape') togglePause();
});
window.addEventListener('keyup', (e) => { if (['ArrowLeft', 'ArrowRight', 'a', 'd'].includes(e.key)) keyDir = 0; });
onHidden(() => togglePause(true));

sdk.on('init', (p) => { progress.load(p.save); reduced = p.reducedMotion; setMuted(p.muted); sdk.ready(['save', 'pause', 'mute', 'score', 'levels', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements', 'screenshot']); intro(); })
  .on('restart', () => intro())
  .on('pause', () => togglePause(true))
  .on('resume', () => togglePause(false))
  .on('settings', (p) => { if (p.muted !== undefined) setMuted(p.muted); if (p.reducedMotion !== undefined) reduced = p.reducedMotion; });
