/**
 * Pair Bloom renders cards as real buttons (not canvas) so it works with screen readers,
 * keyboard and switch access. Glyphs differ by petal count and centre shape, not only colour.
 */
import { pairbloom } from '@h5/games-core';
import { iconButton, modeTag, onHidden, Overlay, Sound, Progress } from '../shared/shell';
import { H5Game } from '@h5/sdk/client';

type Level = pairbloom.PairBloomLevel;
const COLORS = ['#ff7aa2', '#ffd166', '#7cf3ff', '#b69cff', '#8ef58a'];
const NAMES = ['rose', 'sun', 'sky', 'violet', 'leaf'];
const CENTRES = ['circle', 'square', 'diamond'];

function glyphSvg(id: number): string {
  const petals = 3 + (id % 5);
  const color = COLORS[Math.floor(id / 3) % 5]!;
  const centre = CENTRES[id % 3]!;
  let p = '';
  for (let i = 0; i < petals; i++) {
    const a = (i / petals) * 360;
    p += `<ellipse cx="50" cy="27" rx="11" ry="20" fill="${color}" transform="rotate(${a} 50 50)" opacity=".92"/>`;
  }
  const c = centre === 'circle' ? '<circle cx="50" cy="50" r="11" fill="#1b1035"/>'
    : centre === 'square' ? '<rect x="40" y="40" width="20" height="20" rx="3" fill="#1b1035"/>'
    : '<path d="M50 37 63 50 50 63 37 50z" fill="#1b1035"/>';
  return `<svg viewBox="0 0 100 100" aria-hidden="true" width="100%" height="100%">${p}${c}</svg>`;
}
const glyphName = (id: number) => `${3 + (id % 5)}-petal ${NAMES[Math.floor(id / 3) % 5]} with ${CENTRES[id % 3]} centre`;

const app = document.getElementById('app')!;
const sdk = new H5Game();
const progress = new Progress(sdk, 'pair-bloom');
const sound = new Sound();
const style = document.createElement('style');
style.textContent = `.board{display:grid;gap:clamp(4px,1.4vmin,10px);padding:56px 10px 10px;width:min(100%,92vmin);margin:auto}
.card{aspect-ratio:3/4;border:0;border-radius:14px;background:linear-gradient(160deg,#2c5a3c,#18352a);box-shadow:inset 0 0 0 2px #ffffff22;cursor:pointer;padding:8%;transition:transform .18s}
.card:focus-visible{outline:3px solid #ffd166;outline-offset:2px}
.card.up{background:#f7f3e8;transform:rotateY(0)}
.card.matched{background:#e8f7e8;box-shadow:inset 0 0 0 3px #8ef58a;cursor:default}
.card .back{display:block;width:40%;height:40%;margin:auto;border-radius:50%;background:radial-gradient(#ffffff40,transparent 70%)}`;
document.head.appendChild(style);

const hud = document.createElement('div');
hud.className = 'hud';
const info = document.createElement('span');
info.className = 'pill';
const right = document.createElement('div');
right.style.cssText = 'display:flex;gap:6px';
const muteBtn = iconButton('Mute sound', '🔊', () => setMuted(!sound.muted));
const peekBtn = iconButton('Peek hint (marks this round as assisted)', '👁 Peek', () => { void peek(); });
right.append(peekBtn, muteBtn);
hud.append(info, right);
const board = document.createElement('div');
board.className = 'board';
board.setAttribute('role', 'grid');
board.setAttribute('aria-label', 'Cards');
const live = document.createElement('div');
live.className = 'sr-only';
live.setAttribute('aria-live', 'polite');
app.append(hud, board, live);
const overlay = new Overlay(app);

let level: Level = 'sprout';
let st = pairbloom.createPairBloom(1, level);
let flips: number[] = [];
let startedAt = 0, running = false, peeking = false, hideTimer = 0, busy = false;
let buttons: HTMLButtonElement[] = [];
let cols = 4;

function setMuted(m: boolean) { sound.muted = m; muteBtn.textContent = m ? '🔇' : '🔊'; }
function updateInfo() { info.textContent = `Score ${st.score} · Misses ${st.misses}${st.peeks ? ' · Assisted' : ''}`; }

function intro() {
  running = false;
  overlay.show(`${modeTag(sdk.mode)}<h1>Pair Bloom</h1>${progress.summaryHtml()}<p>Flip two cards at a time and match the blooms. Streaks earn bonus points; misses cost a little. No timer, take your time.</p><p><small>Using Peek marks the round as assisted (it won't rank).</small></p>`,
    // The level played last time comes first (it gets focus); the choice is saved with the player's progress.
    ([['sprout', 'Sprout · 12'], ['bloom', 'Bloom · 20'], ['garden', 'Garden · 30']] as [Level, string][])
      // Daily, event and challenge runs are played on one fixed size so everyone shares a board.
      .filter(([l]) => !sdk.fixedVariant || l === sdk.fixedVariant)
      .sort((a, b) => Number(b[0] === progress.data.prefs.level) - Number(a[0] === progress.data.prefs.level))
      .map(([l, label], i) => ({ label, onClick: () => begin(l), secondary: i > 0 })));
}

function begin(l: Level) {
  level = l;
  if (progress.data.prefs.level !== l) progress.setPref('level', l);
  st = pairbloom.createPairBloom(sdk.seed, level);
  // Server-revealed runs (SCR-013): the layout is unknown until each card is flipped.
  if (sdk.serverReveal) st.deck = st.deck.map(() => -1);
  flips = [];
  busy = false;
  running = true;
  startedAt = performance.now();
  const n = st.deck.length;
  cols = n === 12 ? 4 : n === 20 ? 5 : 6;
  board.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
  board.innerHTML = '';
  buttons = st.deck.map((_, i) => {
    const b = document.createElement('button');
    b.className = 'card';
    b.dataset.i = String(i);
    b.addEventListener('click', () => { void onFlip(i); });
    b.addEventListener('keydown', (e) => nav(e, i));
    board.appendChild(b);
    return b;
  });
  render();
  overlay.hide();
  buttons[0]?.focus();
  sdk.start();
  updateInfo();
}

function render() {
  st.deck.forEach((g, i) => {
    const b = buttons[i]!;
    const up = peeking || st.matched[i] || st.open.includes(i);
    b.className = 'card' + (st.matched[i] ? ' matched' : up ? ' up' : '');
    b.innerHTML = up ? glyphSvg(g) : '<span class="back"></span>';
    b.setAttribute('aria-label', `Card ${i + 1}: ${up ? glyphName(g) : 'face down'}${st.matched[i] ? ', matched' : ''}`);
    b.setAttribute('aria-disabled', String(!!st.matched[i]));
  });
}

async function onFlip(i: number) {
  if (!running || peeking || busy) return;
  if (st.matched[i] || (st.open.length < 2 && st.open.includes(i))) return;
  clearTimeout(hideTimer);
  if (sdk.serverReveal) {
    busy = true;
    try {
      const faces = await sdk.reveal(level, 'flip', i);
      for (const f of faces) st.deck[f.index] = f.face;
    } catch {
      busy = false;
      revealFailed();
      return;
    }
    busy = false;
    if (!running) return;
  }
  const r = pairbloom.flip(st, i);
  if (r === 'invalid') return;
  flips.push(i);
  if (r === 'match') { sound.beep(660, 90, 'triangle'); setTimeout(() => sound.beep(990, 120, 'triangle'), 90); live.textContent = `Match! ${glyphName(st.deck[i]!)}.`; sdk.score(st.score); }
  else if (r === 'miss') { sound.beep(220, 120, 'square', 0.03); live.textContent = 'No match.'; hideTimer = window.setTimeout(() => { if (st.open.length === 2) { st.open = []; render(); } }, 900); }
  else { sound.beep(440, 50); live.textContent = glyphName(st.deck[i]!); }
  render();
  updateInfo();
  if (st.done) finish();
}

function revealFailed() {
  running = false;
  sdk.error('reveal_failed', 'Could not reach the server to reveal a card');
  overlay.show('<h1>Connection lost</h1><p>Cards are revealed by the server, and we could not reach it. Check your connection and start again.</p>', [{ label: 'Start again', onClick: () => intro() }]);
}

async function peek() {
  if (!running || peeking || busy) return;
  if (sdk.serverReveal) {
    busy = true;
    try {
      const faces = await sdk.reveal(level, 'peek');
      for (const f of faces) st.deck[f.index] = f.face;
    } catch {
      busy = false;
      revealFailed();
      return;
    }
    busy = false;
  }
  st.peeks++;
  peeking = true;
  render();
  updateInfo();
  setTimeout(() => { peeking = false; render(); }, 1400);
}

function finish() {
  running = false;
  const durationMs = Math.round(performance.now() - startedAt);
  progress.record(st.score);
  sdk.gameOver({ score: st.score, durationMs, replay: { level, flips, peeks: st.peeks }, assisted: st.peeks > 0, stats: { moves: st.moves, misses: st.misses } });
  setTimeout(() => overlay.show(`<h1>Garden cleared!</h1><div class="big">${st.score}</div><p>${st.moves} moves · ${st.misses} misses · best streak ${st.bestStreak}${st.peeks ? ' · assisted' : ''}</p>`,
    sdk.embedded ? [] : [{ label: 'Play again', onClick: () => { sdk.seed = (Math.random() * 2 ** 32) >>> 0; intro(); } }]), 500);
}

function nav(e: KeyboardEvent, i: number) {
  const d: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols };
  if (e.key in d) {
    e.preventDefault();
    const j = Math.min(buttons.length - 1, Math.max(0, i + d[e.key]!));
    buttons[j]?.focus();
  } else if (e.key === 'h' || e.key === 'H') void peek();
}

onHidden(() => { /* No timer in Pair Bloom: nothing to pause. */ });
sdk.on('init', (p) => { progress.load(p.save); setMuted(p.muted); sdk.ready(['save', 'mute', 'score', 'replay', 'daily', 'practice', 'hints', 'keyboard', 'touch', 'reduced-motion', 'achievements', 'server-reveal']); intro(); })
  .on('restart', () => intro())
  .on('settings', (p) => { if (p.muted !== undefined) setMuted(p.muted); });
