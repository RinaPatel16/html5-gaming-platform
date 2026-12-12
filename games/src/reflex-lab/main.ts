import { reflex } from '@h5/games-core';
import { H5Game } from '@h5/sdk/client';
import { iconButton, modeTag, onHidden, Overlay, Sound, Progress } from '../shared/shell';

const app = document.getElementById('app')!;
const sdk = new H5Game();
const progress = new Progress(sdk, 'reflex-lab');
const sound = new Sound();
const style = document.createElement('style');
style.textContent = `.panel{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;border:0;width:100%;color:#fff;font:800 clamp(28px,8vw,52px) system-ui,sans-serif;cursor:pointer;text-align:center;padding:60px 20px 20px}
.panel small{font-size:clamp(15px,3.6vw,20px);font-weight:600;opacity:.9}
.panel.wait{background:#7a1f3d}.panel.go{background:#1f9d55}.panel.idle{background:#16324a}.panel.early{background:#a35a00}
.panel:focus-visible{outline:4px solid #ffd166;outline-offset:-8px}
.dots{display:flex;gap:8px}.dots i{width:14px;height:14px;border-radius:50%;background:#ffffff33}.dots i.done{background:#ffd166}`;
document.head.appendChild(style);

const panel = document.createElement('button');
panel.className = 'panel idle';
panel.setAttribute('aria-live', 'assertive');
const hud = document.createElement('div');
hud.className = 'hud';
const info = document.createElement('span');
info.className = 'pill';
const muteBtn = iconButton('Mute sound', '🔊', () => setMuted(!sound.muted));
hud.append(info, muteBtn);
app.append(panel, hud);
const overlay = new Overlay(app);

let delays: number[] = [];
let times: number[] = [];
let round = 0, phase: 'idle' | 'wait' | 'go' | 'done' = 'idle', goAt = 0, timer = 0, startedAt = 0;

function setMuted(m: boolean) { sound.muted = m; muteBtn.textContent = m ? '🔇' : '🔊'; }
function dots() { return `<span class="dots" aria-hidden="true">${Array.from({ length: reflex.REFLEX_ROUNDS }, (_, i) => `<i class="${i < times.length ? 'done' : ''}"></i>`).join('')}</span>`; }

function intro() {
  phase = 'idle';
  clearTimeout(timer);
  overlay.show(`${modeTag(sdk.mode)}<h1>Reflex Lab</h1>${progress.summaryHtml()}<p>Five rounds. When the panel turns <b>green</b>, tap, click or press Space as fast as you can. Pressing early is a false start and repeats the round.</p>`, [{ label: 'Start', onClick: begin }]);
}

function begin() {
  delays = reflex.reflexDelays(sdk.seed);
  times = []; round = 0;
  overlay.hide();
  startedAt = performance.now();
  sdk.start();
  arm();
  panel.focus();
}

function arm() {
  phase = 'wait';
  panel.className = 'panel wait';
  panel.innerHTML = `Wait for green…<small>Round ${round + 1} of ${reflex.REFLEX_ROUNDS}</small>${dots()}`;
  info.textContent = times.length ? `Last ${times[times.length - 1]} ms` : 'Get ready';
  timer = window.setTimeout(() => {
    phase = 'go';
    goAt = performance.now();
    panel.className = 'panel go';
    panel.innerHTML = `GO!${dots()}`;
    sound.beep(880, 120, 'square', 0.05);
  }, delays[round]!);
}

function press() {
  if (phase === 'wait') {
    clearTimeout(timer);
    phase = 'idle';
    panel.className = 'panel early';
    panel.innerHTML = `Too early!<small>Tap to retry this round</small>${dots()}`;
    sound.beep(160, 200, 'sawtooth', 0.04);
    setTimeout(() => { phase = 'done'; }, 400);
    return;
  }
  if (phase === 'done') { phase = 'idle'; arm(); return; }
  if (phase !== 'go') return;
  const ms = Math.round(performance.now() - goAt);
  times.push(ms);
  round++;
  sound.beep(520, 60, 'triangle');
  sdk.score(times.reduce((s, t) => s + Math.max(0, 600 - t), 0));
  if (round >= reflex.REFLEX_ROUNDS) return finish();
  phase = 'done';
  panel.className = 'panel idle';
  panel.innerHTML = `${ms} ms<small>Tap for the next round</small>${dots()}`;
}

function finish() {
  phase = 'idle';
  const r = reflex.scoreReflex(times);
  progress.record(r.score);
  sdk.gameOver({ score: r.score, durationMs: Math.round(performance.now() - startedAt), replay: { times }, stats: { averageMs: r.averageMs } });
  panel.className = 'panel idle';
  panel.innerHTML = '';
  overlay.show(`<h1>Average ${r.averageMs} ms</h1><div class="big">${r.score}</div><p>${times.map((t) => `${t} ms`).join(' · ')}</p><p><small>Reaction times are measured on your device, so this score is plausibility-checked, not verified.</small></p>`,
    sdk.embedded ? [] : [{ label: 'Try again', onClick: () => { sdk.seed = (Math.random() * 2 ** 32) >>> 0; begin(); } }]);
}

panel.addEventListener('pointerdown', (e) => { e.preventDefault(); press(); });
window.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !overlay.visible) { e.preventDefault(); if (!e.repeat) press(); } });
onHidden(() => { if (phase === 'wait' || phase === 'go') { clearTimeout(timer); phase = 'done'; panel.className = 'panel idle'; panel.innerHTML = `Paused<small>Tap to redo this round</small>${dots()}`; } });

sdk.on('init', (p) => { progress.load(p.save); setMuted(p.muted); sdk.ready(['save', 'mute', 'score', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements']); intro(); })
  .on('restart', () => intro())
  .on('pause', () => { if (phase === 'wait' || phase === 'go') { clearTimeout(timer); phase = 'done'; } })
  .on('settings', (p) => { if (p.muted !== undefined) setMuted(p.muted); });
