/**
 * Tower Tactics: 49 real buttons. Your land is gold with a square tower, the computer's is violet with a round
 * tower, rocks are grey with a cross, and squares you can build on are outlined.
 */
import { towertactics as tt } from '@h5/games-core';
import { iconButton, modeTag, Overlay, Sound, Progress } from '../shared/shell';
import { H5Game } from '@h5/sdk/client';

type Level = tt.Level;
const N = tt.TT_N;
const app = document.getElementById('app')!;
const sdk = new H5Game();
const progress = new Progress(sdk, 'tower-tactics');
const sound = new Sound();
const style = document.createElement('style');
style.textContent = `.tt{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;width:min(94vw,70vh,520px);aspect-ratio:1;margin-top:46px;padding:6px;border-radius:14px;background:#2a2340}
.tt button{border:0;border-radius:8px;background:#3d3560;color:#fff;font:900 clamp(14px,4vmin,28px) system-ui;cursor:pointer;padding:0}
.tt button.can{box-shadow:inset 0 0 0 3px #ffd166}.tt button:focus-visible{outline:3px solid #fff}
.tt .p1{background:#c9962a}.tt .p2{background:#7b5bd6}.tt .rock{background:#6b6b78;cursor:default}`;
document.head.appendChild(style);
const hud = document.createElement('div'); hud.className = 'hud';
const info = document.createElement('span'); info.className = 'pill';
const muteBtn = iconButton('Mute sound', '🔊', () => setMuted(!sound.muted));
hud.append(info, muteBtn);
const board = document.createElement('div'); board.className = 'tt'; board.setAttribute('aria-label', 'Board, 7 by 7');
const live = document.createElement('div'); live.className = 'sr-only'; live.setAttribute('aria-live', 'assertive');
app.append(hud, board, live);
const overlay = new Overlay(app);
let s = tt.createTowers(1, 'hard');
let moves: number[] = [];
let running = false, startedAt = 0;
const cells = Array.from({ length: N * N }, (_, i) => {
  const b = document.createElement('button');
  b.addEventListener('click', () => build(i));
  b.addEventListener('keydown', (e) => {
    const mv: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -N, ArrowDown: N };
    if (e.key in mv) { e.preventDefault(); const n = i + mv[e.key]!; if (n >= 0 && n < N * N && !(Math.abs(mv[e.key]!) === 1 && Math.floor(n / N) !== Math.floor(i / N))) cells[n]!.focus(); }
  });
  board.appendChild(b);
  return b;
});
function setMuted(m: boolean) { sound.muted = m; muteBtn.textContent = m ? '🔇' : '🔊'; }
function render() {
  const can = new Set(running ? tt.legal(s.board, 1) : []);
  cells.forEach((b, i) => {
    const v = s.board[i]!;
    b.className = v === 1 ? 'p1' : v === 2 ? 'p2' : v === -1 ? 'rock' : can.has(i) ? 'can' : '';
    b.textContent = v === 1 ? '▣' : v === 2 ? '●' : v === -1 ? '✕' : '';
    b.setAttribute('aria-label', `Row ${Math.floor(i / N) + 1}, column ${(i % N) + 1}: ${v === 1 ? 'yours' : v === 2 ? 'computer' : v === -1 ? 'rock' : can.has(i) ? 'you can build here' : 'empty'}`);
    b.setAttribute('aria-disabled', String(!can.has(i)));
  });
  info.textContent = `You ${tt.count(s.board, 1)} · Computer ${tt.count(s.board, 2)}`;
}
function build(i: number) {
  if (!running) return;
  const mine = tt.count(s.board, 1), theirs = tt.count(s.board, 2);
  if (!tt.playerBuild(s, i)) { sound.beep(160, 40, 'square', 0.02); return; }
  moves.push(i);
  const gained = tt.count(s.board, 1) - mine - 1;
  sound.beep(gained > 0 ? 880 : 520, 70, 'triangle');
  live.textContent = `${gained > 0 ? `You captured ${gained}. ` : ''}Computer now holds ${tt.count(s.board, 2)} (was ${theirs}). You hold ${tt.count(s.board, 1)}.`;
  render();
  if (s.over) finish();
}
function intro() {
  running = false; render();
  overlay.show(`${modeTag(sdk.mode)}<h1>Tower Tactics</h1>${progress.summaryHtml()}<p>Build on a square next to your land (outlined). Surround the computer's squares to capture them. When nobody can build, more land wins.</p>`,
    ([['hard', 'Hard computer'], ['easy', 'Easy computer']] as [Level, string][])
      .filter(([l]) => !sdk.fixedVariant || l === sdk.fixedVariant)
      .map(([l, label]) => ({ label, onClick: () => begin(l) })));
}
function begin(l: Level) {
  progress.setPref('level', l);
  s = tt.createTowers(sdk.seed, l); moves = []; running = true; startedAt = performance.now();
  overlay.hide(); render(); sdk.start(); cells[tt.legal(s.board, 1)[0] ?? 0]!.focus();
}
function finish() {
  running = false; render();
  const score = tt.ttScore(s), durationMs = Math.round(performance.now() - startedAt);
  const me = tt.count(s.board, 1), ai = tt.count(s.board, 2);
  progress.record(score); sdk.score(score);
  sdk.gameOver({ score, durationMs, replay: { level: s.level, moves }, stats: { land: me } });
  overlay.show(`<h1>${me > ai ? 'You win!' : me === ai ? 'A draw' : 'The computer wins'}</h1><div class="big">${score}</div><p>Your land ${me} · Computer ${ai}</p>`, sdk.embedded ? [] : [{ label: 'Play again', onClick: () => { sdk.seed = (Math.random() * 2 ** 32) >>> 0; intro(); } }]);
}
sdk.on('init', (p) => { progress.load(p.save); setMuted(p.muted); sdk.ready(['save', 'mute', 'score', 'replay', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements']); intro(); })
  .on('restart', () => intro())
  .on('settings', (p) => { if (p.muted !== undefined) setMuted(p.muted); });
