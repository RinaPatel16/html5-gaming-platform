/**
 * Mini Maker (STU-013): plays a player's mini game from template settings. Players never send code: the settings are
 * checked against fixed templates (catch and quiz) and drawn by this game, on the isolated games origin.
 */
import { creations, mulberry32 } from '@h5/games-core';
import { createShell, esc, iconButton, modeTag, onHidden } from '../shared/shell';

const W = 480, H = 640;
const sh = createShell({ title: 'Mini game', width: W, height: H, capabilities: [], howTo: '' });
const { sdk, ctx, overlay, sound, canvas } = sh;

const THEMES: Record<creations.MiniTheme, { top: string; bottom: string; good: string; bad: string; ink: string }> = {
  night: { top: '#141a3a', bottom: '#05060f', good: '#ffd166', bad: '#ff5d73', ink: '#f4f1ff' },
  forest: { top: '#1d3b25', bottom: '#0b1a10', good: '#b8f27c', bad: '#ff8a5c', ink: '#effbe9' },
  ocean: { top: '#0f3a5a', bottom: '#041522', good: '#7cf3ff', bad: '#ff7aa2', ink: '#e9f8ff' },
  sunset: { top: '#5a2340', bottom: '#1c0b14', good: '#ffd166', bad: '#7c8cff', ink: '#fff1e8' },
  candy: { top: '#5b2a6e', bottom: '#22102b', good: '#ff9ad5', bad: '#7cffb2', ink: '#fff0fb' },
};
/** What plays when the file is opened on its own, so the template can be tried. */
const EXAMPLE: creations.MiniConfig = { template: 'catch', theme: 'night', good: 'star', bad: 'drop', speed: 2, seconds: 20 };

let cfg: creations.MiniConfig = EXAMPLE;
let title = 'Star catch (example)', author = 'Joyloop';
let running = false, paused = false, score = 0, startedAt = 0, pausedMs = 0, pauseStart = 0, last = 0;

const info = document.createElement('span');
info.className = 'pill';
sh.hudLeft.appendChild(info);
const muteBtn = iconButton('Mute sound', '🔊', () => setMuted(!sound.muted));
const pauseBtn = iconButton('Pause', '❚❚', () => togglePause());
sh.hudRight.append(muteBtn, pauseBtn);
function setMuted(m: boolean) { sound.muted = m; muteBtn.textContent = m ? '🔇' : '🔊'; }
const theme = () => THEMES[cfg.theme];

function load(): boolean {
  const c = sdk.creation;
  if (!c) return true; // opened on its own: the example
  if (c.kind !== 'mini') return false;
  const v = creations.checkMini(c.config);
  if (!v.ok) return false;
  cfg = v.value; title = c.title; author = c.author;
  return true;
}

function intro() {
  running = false;
  if (!load()) { background(); overlay.show('<h1>Mini game</h1><p>This mini game could not be loaded.</p>', []); return; }
  background();
  const how = cfg.template === 'catch'
    ? `Catch every ${cfg.good} and dodge the ${cfg.bad}s. Three misses with a ${cfg.bad} end the round.<br><small>Move with the mouse, touch or ←/→. P pauses.</small>`
    : `${cfg.questions.length} question${cfg.questions.length > 1 ? 's' : ''}, ${cfg.secondsPerQuestion} seconds each. Pick an answer with a tap or the number keys.`;
  overlay.show(`${modeTag(sdk.mode)}<p class="tag">Player-made mini game</p><h1>${esc(title)}</h1><p>Made by ${esc(author)}.</p><p>${how}</p>`, [{ label: 'Play', onClick: begin }]);
}

function begin() {
  score = 0; pausedMs = 0; paused = false; running = true;
  overlay.hide();
  startedAt = last = performance.now();
  sdk.start();
  if (cfg.template === 'catch') startCatch(); else startQuiz();
}

function finish(text: string) {
  running = false;
  const durationMs = Math.round(performance.now() - startedAt - pausedMs);
  sdk.gameOver({ score, durationMs, stats: { template: cfg.template === 'catch' ? 1 : 2 } });
  overlay.show(`<h1>${esc(text)}</h1><div class="big">${score}</div><p>${esc(title)} by ${esc(author)}</p>`, sdk.embedded ? [] : [{ label: 'Play again', onClick: begin }]);
  sh.announce(`${text} Score ${score}.`);
}

function togglePause(force?: boolean) {
  if (!running) return;
  const next = force ?? !paused;
  if (next === paused) return;
  paused = next;
  if (paused) { pauseStart = performance.now(); sdk.paused(); overlay.show('<h1>Paused</h1>', [{ label: 'Resume', onClick: () => togglePause(false) }]); }
  else {
    pausedMs += performance.now() - pauseStart; last = performance.now(); sdk.resumed(); overlay.hide();
    if (cfg.template === 'catch') requestAnimationFrame(catchLoop); else showQuestion(false);
  }
}

function background() {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, theme().top); g.addColorStop(1, theme().bottom);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
}

function shape(kind: creations.MiniShape, x: number, y: number, r: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  if (kind === 'circle') ctx.arc(x, y, r, 0, Math.PI * 2);
  else if (kind === 'square') ctx.roundRect(x - r, y - r, r * 2, r * 2, 4);
  else if (kind === 'star') for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
  else if (kind === 'heart') { ctx.moveTo(x, y + r * 0.8); ctx.bezierCurveTo(x - r * 1.4, y - r * 0.2, x - r * 0.6, y - r * 1.2, x, y - r * 0.4); ctx.bezierCurveTo(x + r * 0.6, y - r * 1.2, x + r * 1.4, y - r * 0.2, x, y + r * 0.8); }
  else if (kind === 'leaf') { ctx.ellipse(x, y, r * 0.55, r, Math.PI / 5, 0, Math.PI * 2); }
  else { ctx.moveTo(x, y - r); ctx.quadraticCurveTo(x + r, y + r * 0.2, x, y + r); ctx.quadraticCurveTo(x - r, y + r * 0.2, x, y - r); }
  ctx.fill();
}

// ---------- Catch template ----------
interface Item { x: number; y: number; good: boolean }
let items: Item[] = [], basketX = W / 2, keyDir = 0, misses = 0, spawnIn = 0, rng = mulberry32(1);
function startCatch() {
  const c = cfg as creations.CatchConfig;
  items = []; misses = 0; spawnIn = 0; basketX = W / 2; rng = mulberry32(sdk.seed || 1);
  canvas.focus();
  info.textContent = `Score 0 · ${c.seconds}s`;
  requestAnimationFrame(catchLoop);
}
function catchLoop(now: number) {
  if (!running || paused) return;
  const c = cfg as creations.CatchConfig;
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  const left = c.seconds - (now - startedAt - pausedMs) / 1000;
  if (keyDir) basketX = Math.max(40, Math.min(W - 40, basketX + keyDir * 420 * dt * sdk.sensitivity));
  spawnIn -= dt;
  if (spawnIn <= 0) { items.push({ x: 30 + rng() * (W - 60), y: -20, good: rng() < 0.7 }); spawnIn = 1.1 / (0.6 + c.speed * 0.35); }
  const fall = 140 + c.speed * 50;
  for (const it of items) it.y += fall * dt;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]!;
    if (it.y > H - 70 && it.y < H - 30 && Math.abs(it.x - basketX) < 52) {
      items.splice(i, 1);
      if (it.good) { score += 10; sound.beep(880, 60, 'triangle'); sdk.score(score); }
      else { misses++; sound.beep(140, 200, 'sawtooth', 0.05); sh.announce(`Ouch. ${3 - misses} left.`); }
    } else if (it.y > H + 20) items.splice(i, 1);
  }
  info.textContent = `Score ${score} · ${Math.max(0, Math.ceil(left))}s · ${'♥'.repeat(Math.max(0, 3 - misses))}`;
  background();
  const t = theme();
  for (const it of items) shape(it.good ? c.good : c.bad, it.x, it.y, 16, it.good ? t.good : t.bad);
  ctx.fillStyle = t.ink; ctx.beginPath(); ctx.roundRect(basketX - 46, H - 52, 92, 16, 8); ctx.fill();
  if (misses >= 3) return finish('Round over');
  if (left <= 0) return finish('Time!');
  requestAnimationFrame(catchLoop);
}
function toLocalX(clientX: number) { const r = canvas.getBoundingClientRect(); return ((clientX - r.left) / r.width) * W; }
canvas.addEventListener('pointermove', (e) => { basketX = Math.max(40, Math.min(W - 40, toLocalX(e.clientX))); });
canvas.addEventListener('pointerdown', (e) => { basketX = Math.max(40, Math.min(W - 40, toLocalX(e.clientX))); });

// ---------- Quiz template ----------
let qi = 0, qLeft = 0, qTimer: ReturnType<typeof setInterval> | undefined;
function startQuiz() { qi = 0; showQuestion(true); }
function showQuestion(fresh: boolean) {
  const c = cfg as creations.QuizConfig;
  const q = c.questions[qi]!;
  if (fresh) qLeft = c.secondsPerQuestion;
  background();
  info.textContent = `Score ${score} · Question ${qi + 1} of ${c.questions.length}`;
  overlay.show(`<p class="tag">Question ${qi + 1} of ${c.questions.length} · <span data-left>${qLeft}</span>s</p><h2>${esc(q.q)}</h2>`,
    q.answers.map((a, i) => ({ label: `${i + 1}. ${a}`, onClick: () => answer(i) })));
  clearInterval(qTimer);
  qTimer = setInterval(() => {
    if (paused || !running) return;
    qLeft--;
    const el = overlay.el.querySelector('[data-left]');
    if (el) el.textContent = String(qLeft);
    if (qLeft <= 0) answer(-1);
  }, 1000);
}
function answer(i: number) {
  if (!running || paused) return;
  clearInterval(qTimer);
  const c = cfg as creations.QuizConfig;
  const right = i === c.questions[qi]!.correct;
  if (right) { score += 100; sound.beep(880, 90, 'triangle'); sdk.score(score); }
  else sound.beep(160, 160, 'square', 0.04);
  sh.announce(right ? 'Correct.' : `Not quite. The answer was ${c.questions[qi]!.answers[c.questions[qi]!.correct]}.`);
  qi++;
  if (qi >= c.questions.length) return finish(score === c.questions.length * 100 ? 'Perfect!' : 'Quiz done');
  showQuestion(true);
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'a') { keyDir = -1; e.preventDefault(); }
  else if (e.key === 'ArrowRight' || e.key === 'd') { keyDir = 1; e.preventDefault(); }
  else if (e.key === 'p' || e.key === 'P' || e.key === 'Escape') togglePause();
  else if (running && !paused && cfg.template === 'quiz' && /^[1-4]$/.test(e.key)) { const n = Number(e.key) - 1; if (n < (cfg as creations.QuizConfig).questions[qi]!.answers.length) answer(n); }
});
window.addEventListener('keyup', (e) => { if (['ArrowLeft', 'ArrowRight', 'a', 'd'].includes(e.key)) keyDir = 0; });
onHidden(() => togglePause(true));

sdk.on('init', (p) => { setMuted(p.muted); sdk.ready(['pause', 'mute', 'score', 'practice', 'keyboard', 'touch', 'reduced-motion']); intro(); })
  .on('restart', () => { clearInterval(qTimer); intro(); })
  .on('pause', () => togglePause(true))
  .on('resume', () => togglePause(false))
  .on('settings', (p) => { if (p.muted !== undefined) setMuted(p.muted); });
