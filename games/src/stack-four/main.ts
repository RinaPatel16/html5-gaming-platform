/**
 * Stack Four: each column is a real button, so the game is playable by keyboard, switch and screen reader.
 * Player discs are solid; computer discs are ringed, so they differ by shape as well as colour.
 */
import { stackfour } from '@h5/games-core';
import { iconButton, modeTag, Overlay, Sound, Progress } from '../shared/shell';
import { H5Game } from '@h5/sdk/client';
import type { RoomState } from '@h5/sdk/protocol';

type Level = stackfour.Level;
const { COLS, ROWS } = stackfour;
const app = document.getElementById('app')!;
const sdk = new H5Game();
const progress = new Progress(sdk, 'stack-four');
const sound = new Sound();
const style = document.createElement('style');
style.textContent = `.sf{display:grid;grid-template-columns:repeat(7,1fr);gap:6px;padding:10px;border-radius:18px;background:#1d3a8a;width:min(94vw,80vh,560px);margin-top:44px}
.sf button{display:grid;grid-template-rows:repeat(6,1fr);gap:6px;border:0;background:transparent;padding:4px;border-radius:12px;cursor:pointer}
.sf button:focus-visible,.sf button.sel{outline:3px solid #ffd166;outline-offset:1px}
.sf i{display:block;aspect-ratio:1;border-radius:50%;background:#0d1f4f;box-shadow:inset 0 3px 6px #0008}
.sf i.p1{background:radial-gradient(circle at 35% 35%,#ffe49a,#f2b52a)}
.sf i.p2{background:radial-gradient(circle at 35% 35%,#d6c4ff,#8f6ae6);box-shadow:inset 0 0 0 6px #5a3db0}
.sf i.win{outline:3px solid #fff}`;
document.head.appendChild(style);

const hud = document.createElement('div');
hud.className = 'hud';
const info = document.createElement('span');
info.className = 'pill';
const muteBtn = iconButton('Mute sound', '🔊', () => setMuted(!sound.muted));
hud.append(info, muteBtn);
const board = document.createElement('div');
board.className = 'sf';
board.setAttribute('aria-label', 'Frame, 7 columns');
const live = document.createElement('div');
live.className = 'sr-only';
live.setAttribute('aria-live', 'assertive');
app.append(hud, board, live);
const overlay = new Overlay(app);

let st = stackfour.createStack(1, 'hard');
let cols: number[] = [];
let running = false, thinking = false, startedAt = 0, sel = 3;
/** Live room (SOC-002): the server referees; we only draw its state and send moves. */
let room: RoomState | null = null;
const columns = Array.from({ length: COLS }, (_, c) => {
  const b = document.createElement('button');
  for (let r = 0; r < ROWS; r++) b.appendChild(document.createElement('i'));
  b.addEventListener('click', () => { sel = c; if (room) roomMove(c); else play(c); });
  b.addEventListener('focus', () => { sel = c; highlight(); });
  board.appendChild(b);
  return b;
});

function setMuted(m: boolean) { sound.muted = m; muteBtn.textContent = m ? '🔇' : '🔊'; }
function highlight() { columns.forEach((b, c) => b.classList.toggle('sel', c === sel)); }

function render() {
  columns.forEach((b, c) => {
    const discs = b.querySelectorAll('i');
    let filled = 0;
    for (let r = 0; r < ROWS; r++) {
      const v = st.board[r * COLS + c]!;
      if (v) filled++;
      discs[r]!.className = (v ? `p${v}` : '') + (st.line.includes(r * COLS + c) ? ' win' : '');
    }
    b.setAttribute('aria-label', `Column ${c + 1}: ${filled === ROWS ? 'full' : `${ROWS - filled} spaces left`}`);
    b.disabled = filled === ROWS || !running;
  });
  if (room) { info.textContent = roomInfo(); return; }
  info.textContent = `${st.level === 'hard' ? 'Hard' : 'Easy'} · ${thinking ? 'Computer thinking…' : running ? 'Your turn' : ''}`;
}

function intro() {
  running = false;
  if (sdk.mode === 'room') { overlay.show('<h1>Stack Four</h1><p>Connecting to the room…</p>', []); return; }
  overlay.show(`${modeTag(sdk.mode)}<h1>Stack Four</h1>${progress.summaryHtml()}<p>Drop your gold discs and line up four in a row, column or diagonal before the computer does. Quicker wins score more.</p>`,
    ([['hard', 'Hard computer'], ['easy', 'Easy computer']] as [Level, string][])
      .filter(([l]) => !sdk.fixedVariant || l === sdk.fixedVariant)
      .sort((a, b) => Number(b[0] === progress.data.prefs.level) - Number(a[0] === progress.data.prefs.level))
      .map(([l, label], i) => ({ label, onClick: () => begin(l), secondary: i > 0 })));
}

function begin(l: Level) {
  if (progress.data.prefs.level !== l) progress.setPref('level', l);
  st = stackfour.createStack(sdk.seed, l);
  cols = []; running = true; thinking = false; sel = 3;
  startedAt = performance.now();
  overlay.hide();
  render(); highlight();
  columns[sel]!.focus();
  sdk.start();
}

function play(c: number) {
  if (!running || thinking || st.turn !== 1) return;
  if (!stackfour.drop(st, c)) { sound.beep(180, 60, 'square', 0.03); return; }
  cols.push(c);
  sound.beep(440, 50);
  live.textContent = `You dropped in column ${c + 1}.`;
  render();
  if (st.winner) return finish();
  thinking = true;
  render();
  setTimeout(() => {
    const cc = stackfour.computerMove(st);
    stackfour.drop(st, cc);
    thinking = false;
    sound.beep(300, 50, 'triangle');
    live.textContent = `Computer dropped in column ${cc + 1}.`;
    render();
    if (st.winner) finish();
    else columns[sel]?.focus();
  }, sdk.reducedMotion ? 150 : 450);
}

function finish() {
  running = false;
  render();
  const score = stackfour.stackScore(st);
  const durationMs = Math.round(performance.now() - startedAt);
  progress.record(score);
  sdk.gameOver({ score, durationMs, replay: { level: st.level, cols }, stats: { moves: st.playerMoves } });
  const title = st.winner === 1 ? 'You win!' : st.winner === 'draw' ? 'A draw' : 'The computer wins';
  live.textContent = title;
  setTimeout(() => overlay.show(`<h1>${title}</h1><div class="big">${score}</div><p>${st.playerMoves} moves</p>`,
    sdk.embedded ? [] : [{ label: 'Play again', onClick: () => { sdk.seed = (Math.random() * 2 ** 32) >>> 0; intro(); } }]), 900);
}

// ---- Live rooms (SOC-002). Seat 0 always plays gold when watching; when playing, your discs are gold. ----
function roomInfo(): string {
  if (!room) return '';
  const opp = room.seat === -1 ? '' : room.names[1 - room.seat] ?? 'opponent';
  if (room.status === 'waiting') return 'Waiting for an opponent…';
  if (room.status === 'over') return room.winner === -1 ? 'Draw' : room.seat === -1 ? `${room.names[room.winner!]} wins` : room.winner === room.seat ? 'You win!' : `${opp} wins`;
  if (room.seat === -1) return `Watching · ${room.names[room.turn]}'s turn`;
  return room.turn === room.seat ? 'Your turn' : `${opp}'s turn`;
}
function applyRoom(p: RoomState) {
  const prev = room;
  room = p;
  overlay.hide();
  const first = (p.turn + p.moves.length) % 2; // replay order: moves alternate starting with the first seat
  const me = p.seat === -1 ? 0 : p.seat;
  st = stackfour.createStack(0, 'easy');
  for (const m of p.moves) stackfour.drop(st, m);
  // stackfour numbers discs 1 and 2 by turn order; recolour so "my" discs (or seat 0's, when watching) are gold.
  if (first !== me) st.board = st.board.map((v) => (v === 1 ? 2 : v === 2 ? 1 : v)) as typeof st.board;
  running = p.status === 'playing' && p.seat !== -1 && p.turn === p.seat;
  if (prev && p.moves.length > prev.moves.length) {
    const last = p.moves[p.moves.length - 1]!;
    const who = (first + p.moves.length - 1) % 2;
    live.textContent = `${who === p.seat ? 'You' : p.names[who]} dropped in column ${last + 1}.`;
    sound.beep(who === p.seat ? 440 : 300, 50, who === p.seat ? 'sine' : 'triangle');
  }
  if (p.status === 'over' && prev?.status !== 'over') live.textContent = roomInfo();
  render();
  if (running) columns[sel]?.focus();
}
function roomMove(c: number) {
  if (!room || !running) return;
  if (stackfour.dropRow(st.board, c) < 0) { sound.beep(180, 60, 'square', 0.03); return; }
  running = false; render(); // wait for the server to confirm
  sdk.move(c);
}

window.addEventListener('keydown', (e) => {
  if (!running) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); sel = (sel + (e.key === 'ArrowLeft' ? COLS - 1 : 1)) % COLS; columns[sel]!.focus(); highlight(); }
  else if ((e.key === 'Enter' || e.key === ' ') && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); if (room) roomMove(sel); else play(sel); }
});

sdk.on('init', (p) => { progress.load(p.save); setMuted(p.muted); sdk.ready(['save', 'mute', 'score', 'replay', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements', 'multiplayer']); intro(); })
  .on('room', (p) => applyRoom(p))
  .on('restart', () => intro())
  .on('settings', (p) => { if (p.muted !== undefined) setMuted(p.muted); });
