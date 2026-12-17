/**
 * Word Weave: 25 letter buttons. Tap letters in order (each must touch the last), or type the word and the
 * game finds a path for it. Weave plays the word; Shuffle spends a turn.
 */
import { wordweave as ww } from '@h5/games-core';
import { iconButton, modeTag, Overlay, Sound, Progress } from '../shared/shell';
import { H5Game } from '@h5/sdk/client';

const N = ww.WW_N;
const app = document.getElementById('app')!;
const sdk = new H5Game();
const progress = new Progress(sdk, 'word-weave');
const sound = new Sound();
const style = document.createElement('style');
style.textContent = `.ww{display:grid;grid-template-columns:repeat(5,1fr);gap:6px;width:min(92vw,56vh,420px);aspect-ratio:1;margin-top:46px}
.ww button{border:0;border-radius:12px;background:#f4ecd8;color:#2a1d3a;font:900 clamp(18px,6vmin,36px) system-ui;position:relative;cursor:pointer}
.ww button small{position:absolute;right:6px;bottom:3px;font:700 11px system-ui}
.ww button.on{background:#ffd166;outline:3px solid #fff}.ww button:focus-visible{outline:3px solid #7fd1ff}
.wwbar{display:flex;gap:8px;align-items:center;justify-content:center;margin-top:10px;flex-wrap:wrap}
.wwbar output{min-width:8ch;font:800 22px system-ui;color:#fff;letter-spacing:.1em;text-align:center}
.wwbar button{min-height:44px;padding:0 16px;border:0;border-radius:12px;font:700 16px system-ui;cursor:pointer}`;
document.head.appendChild(style);
const hud = document.createElement('div'); hud.className = 'hud';
const info = document.createElement('span'); info.className = 'pill';
const muteBtn = iconButton('Mute sound', '🔊', () => setMuted(!sound.muted));
hud.append(info, muteBtn);
const board = document.createElement('div'); board.className = 'ww'; board.setAttribute('aria-label', 'Letters, 5 by 5');
const bar = document.createElement('div'); bar.className = 'wwbar';
const word = document.createElement('output'); word.setAttribute('aria-live', 'polite');
const mk = (t: string, f: () => void) => { const b = document.createElement('button'); b.textContent = t; b.addEventListener('click', f); return b; };
const weaveBtn = mk('Weave', () => submit());
const clearBtn = mk('Clear', () => { path = []; render(); });
const shuffleBtn = mk('Shuffle (uses a turn)', () => shuffleTurn());
bar.append(word, weaveBtn, clearBtn, shuffleBtn);
const live = document.createElement('div'); live.className = 'sr-only'; live.setAttribute('aria-live', 'assertive');
app.append(hud, board, bar, live);
const overlay = new Overlay(app);
let s = ww.createWeave(1);
let plays: (number[] | 'shuffle')[] = [];
let path: number[] = [];
let running = false, startedAt = 0;
const touching = (a: number, b: number) => a !== b && Math.abs((a % N) - (b % N)) <= 1 && Math.abs(Math.floor(a / N) - Math.floor(b / N)) <= 1;
const cells = Array.from({ length: N * N }, (_, i) => {
  const b = document.createElement('button');
  b.addEventListener('click', () => pick(i));
  board.appendChild(b);
  return b;
});
function setMuted(m: boolean) { sound.muted = m; muteBtn.textContent = m ? '🔇' : '🔊'; }
function render() {
  cells.forEach((b, i) => {
    const L = s.grid[i]!;
    b.innerHTML = `${L}<small>${ww.POINTS[L] ?? 1}</small>`;
    b.classList.toggle('on', path.includes(i));
    b.setAttribute('aria-label', `${L}, ${ww.POINTS[L] ?? 1} points${path.includes(i) ? ', chosen' : ''}`);
    b.setAttribute('aria-pressed', String(path.includes(i)));
  });
  word.textContent = ww.wordOf(s, path);
  info.textContent = `Score ${s.score} · Turn ${Math.min(s.turns + 1, ww.WW_TURNS)} of ${ww.WW_TURNS}`;
  weaveBtn.disabled = !running || path.length < 3;
  shuffleBtn.disabled = clearBtn.disabled = !running;
}
function pick(i: number) {
  if (!running) return;
  if (path[path.length - 1] === i) { path.pop(); render(); return; }
  if (path.includes(i) || path.length >= 6 || (path.length && !touching(path[path.length - 1]!, i))) { sound.beep(180, 40, 'square', 0.02); return; }
  path.push(i); sound.beep(400 + path.length * 60, 30); render();
}
/** Typed words: find a path through touching letters that spells it. */
function findPath(w: string): number[] | null {
  const up = w.toUpperCase();
  const dfs = (p: number[]): number[] | null => {
    if (p.length === up.length) return p;
    for (let i = 0; i < N * N; i++) if (!p.includes(i) && s.grid[i] === up[p.length] && (!p.length || touching(p[p.length - 1]!, i))) { const r = dfs([...p, i]); if (r) return r; }
    return null;
  };
  return dfs([]);
}
let typed = '';
function submit() {
  if (!running || path.length < 3) return;
  const w = ww.wordOf(s, path).toLowerCase();
  const p = path.slice();
  const pts = ww.weave(s, p);
  if (!pts) { live.textContent = `${w.toUpperCase()} is not in our word list.`; sound.beep(180, 120, 'square', 0.03); return; }
  plays.push(p); path = []; typed = '';
  live.textContent = `${w.toUpperCase()}: ${pts} points.`;
  sound.beep(660, 120, 'triangle'); sdk.score(s.score); render();
  if (s.over) finish();
}
function shuffleTurn() { if (!running) return; ww.reshuffle(s); plays.push('shuffle'); path = []; typed = ''; live.textContent = 'New letters.'; render(); if (s.over) finish(); }
function intro() {
  running = false; render();
  overlay.show(`${modeTag(sdk.mode)}<h1>Word Weave</h1>${progress.summaryHtml()}<p>Link touching letters (diagonals count) into words of 3 to 6 letters. Fifteen turns, no timer. Longer words and rarer letters score more.</p><p><small>Tap letters then Weave, or type a word and press Enter.</small></p>`, [{ label: 'Play', onClick: begin }]);
}
function begin() {
  s = ww.createWeave(sdk.seed); plays = []; path = []; typed = ''; running = true; startedAt = performance.now();
  overlay.hide(); render(); sdk.start(); cells[0]!.focus();
}
function finish() {
  running = false; render();
  const durationMs = Math.round(performance.now() - startedAt);
  progress.record(s.score);
  sdk.gameOver({ score: s.score, durationMs, replay: { plays }, stats: { words: s.words.length } });
  const best = s.words.slice().sort((a, b) => ww.wordScore(b) - ww.wordScore(a))[0];
  overlay.show(`<h1>Woven!</h1><div class="big">${s.score}</div><p>${s.words.length} words${best ? ` · best: ${best.toUpperCase()}` : ''}</p>`, sdk.embedded ? [] : [{ label: 'Play again', onClick: () => { sdk.seed = (Math.random() * 2 ** 32) >>> 0; intro(); } }]);
}
window.addEventListener('keydown', (e) => {
  if (!running || (e.target as HTMLElement)?.tagName === 'INPUT') return;
  if (/^[a-zA-Z]$/.test(e.key)) {
    const p = findPath(typed + e.key);
    if (p) { typed += e.key; path = p; render(); } else sound.beep(180, 40, 'square', 0.02);
  } else if (e.key === 'Backspace') { e.preventDefault(); typed = typed.slice(0, -1); path = typed ? findPath(typed) ?? [] : []; render(); }
  else if (e.key === 'Enter' && path.length >= 3 && (e.target as HTMLElement)?.tagName !== 'BUTTON') { e.preventDefault(); submit(); }
});
sdk.on('init', (p) => { progress.load(p.save); setMuted(p.muted); sdk.ready(['save', 'mute', 'score', 'replay', 'daily', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements']); intro(); })
  .on('restart', () => intro())
  .on('settings', (p) => { if (p.muted !== undefined) setMuted(p.muted); });
