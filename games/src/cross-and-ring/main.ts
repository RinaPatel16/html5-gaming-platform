/**
 * Cross and Ring: nine real buttons; crosses and rings differ by shape and are announced.
 */
import { crossring as cr } from '@h5/games-core';
import { iconButton, modeTag, Overlay, Sound, Progress } from '../shared/shell';
import { H5Game } from '@h5/sdk/client';

type Level = cr.Level;
const app = document.getElementById('app')!;
const sdk = new H5Game();
const progress = new Progress(sdk, 'cross-and-ring');
const sound = new Sound();
const style = document.createElement('style');
style.textContent = `.cr{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;width:min(86vw,62vh,420px);aspect-ratio:1;margin-top:48px}
.cr button{border:0;border-radius:16px;background:#20304f;color:#fff;font:900 clamp(36px,12vmin,84px) system-ui;cursor:pointer}
.cr button:focus-visible{outline:4px solid #ffd166}.cr .x{color:#ffd166}.cr .o{color:#7fd1ff}
.tally{margin-top:10px;font:600 15px system-ui;color:#dfe8ff}`;
document.head.appendChild(style);
const hud = document.createElement('div'); hud.className = 'hud';
const info = document.createElement('span'); info.className = 'pill';
const muteBtn = iconButton('Mute sound', '🔊', () => setMuted(!sound.muted));
hud.append(info, muteBtn);
const board = document.createElement('div'); board.className = 'cr'; board.setAttribute('aria-label', 'Grid, 3 by 3');
const tally = document.createElement('div'); tally.className = 'tally';
const live = document.createElement('div'); live.className = 'sr-only'; live.setAttribute('aria-live', 'assertive');
app.append(hud, board, tally, live);
const overlay = new Overlay(app);
let s = cr.createMatch(1, 'medium');
let rounds: number[][] = [];
let running = false, waiting = false, startedAt = 0;
const SPOT = ['top left', 'top middle', 'top right', 'middle left', 'centre', 'middle right', 'bottom left', 'bottom middle', 'bottom right'];
const cells = Array.from({ length: 9 }, (_, i) => {
  const b = document.createElement('button');
  b.addEventListener('click', () => play(i));
  b.addEventListener('keydown', (e) => {
    const mv: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 };
    if (e.key in mv) { e.preventDefault(); const n = i + mv[e.key]!; if (n >= 0 && n < 9) cells[n]!.focus(); }
  });
  board.appendChild(b);
  return b;
});
function setMuted(m: boolean) { sound.muted = m; muteBtn.textContent = m ? '🔇' : '🔊'; }
function render() {
  cells.forEach((b, i) => {
    const v = s.board[i];
    b.textContent = v === 1 ? '✕' : v === 2 ? '◯' : '';
    b.className = v === 1 ? 'x' : v === 2 ? 'o' : '';
    b.setAttribute('aria-label', `${SPOT[i]}: ${v === 1 ? 'cross' : v === 2 ? 'ring' : 'empty'}`);
    b.disabled = !running || waiting || !!v;
  });
  info.textContent = `${s.level[0]!.toUpperCase()}${s.level.slice(1)} · Round ${Math.min(s.round + 1, cr.CR_ROUNDS)} of ${cr.CR_ROUNDS}`;
  tally.textContent = `Won ${s.results.filter((r) => r === 'win').length} · Drawn ${s.results.filter((r) => r === 'draw').length} · Lost ${s.results.filter((r) => r === 'loss').length}`;
}
function newRound() {
  cr.startRound(s); rounds.push([]);
  const ai = s.board.findIndex((v) => v === 2);
  live.textContent = ai >= 0 ? `Round ${s.round + 1}. The computer starts: ring in the ${SPOT[ai]}.` : `Round ${s.round + 1}. You start.`;
  render(); cells.find((b) => !b.disabled)?.focus();
}
function play(i: number) {
  if (!running || waiting) return;
  const before = s.board.slice(), at = s.round;
  if (!cr.place(s, i)) return;
  rounds[rounds.length - 1]!.push(i);
  sound.beep(520, 50, 'triangle');
  const ai = s.board.findIndex((v, k) => v === 2 && before[k] !== 2);
  if (s.round !== at) {
    const r = s.results[s.results.length - 1];
    live.textContent = `${ai >= 0 ? `Ring in the ${SPOT[ai]}. ` : ''}${r === 'win' ? 'You win the round!' : r === 'loss' ? 'The computer wins the round.' : 'A draw.'}`;
    sound.beep(r === 'win' ? 880 : r === 'loss' ? 200 : 440, 200, 'triangle');
    render(); waiting = true;
    setTimeout(() => { waiting = false; if (s.over) finish(); else newRound(); }, 900);
    return;
  }
  live.textContent = `Ring in the ${SPOT[ai]}.`;
  render();
}
function intro() {
  running = false; render();
  overlay.show(`${modeTag(sdk.mode)}<h1>Cross and Ring</h1>${progress.summaryHtml()}<p>Five rounds against the computer. Get three crosses in a row before it gets three rings. You start rounds 1, 3 and 5.</p>`,
    ([['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']] as [Level, string][])
      .filter(([l]) => !sdk.fixedVariant || l === sdk.fixedVariant)
      .map(([l, label]) => ({ label, onClick: () => begin(l) })));
}
function begin(l: Level) {
  progress.setPref('level', l);
  s = cr.createMatch(sdk.seed, l); rounds = []; running = true; startedAt = performance.now();
  overlay.hide(); sdk.start(); newRound();
}
function finish() {
  running = false; render();
  const score = cr.crScore(s), durationMs = Math.round(performance.now() - startedAt);
  progress.record(score);
  sdk.score(score);
  sdk.gameOver({ score, durationMs, replay: { level: s.level, rounds }, stats: { wins: s.results.filter((r) => r === 'win').length } });
  overlay.show(`<h1>Match over</h1><div class="big">${score}</div><p>${tally.textContent}</p>`, sdk.embedded ? [] : [{ label: 'Play again', onClick: () => { sdk.seed = (Math.random() * 2 ** 32) >>> 0; intro(); } }]);
}
sdk.on('init', (p) => { progress.load(p.save); setMuted(p.muted); sdk.ready(['save', 'mute', 'score', 'replay', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements']); intro(); })
  .on('restart', () => intro())
  .on('settings', (p) => { if (p.muted !== undefined) setMuted(p.muted); });
