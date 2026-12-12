import { sprintsums } from '@h5/games-core';
import { H5Game } from '@h5/sdk/client';
import { iconButton, modeTag, onHidden, Overlay, Sound, Progress } from '../shared/shell';

const app = document.getElementById('app')!;
const sdk = new H5Game();
const progress = new Progress(sdk, 'sprint-sums');
const sound = new Sound();
const style = document.createElement('style');
style.textContent = `.ss{display:flex;flex-direction:column;align-items:center;gap:14px;width:min(100%,440px);padding:60px 14px 14px;height:100%;justify-content:center}
.ss .q{font-size:clamp(40px,12vw,64px);font-weight:800;font-variant-numeric:tabular-nums;letter-spacing:1px}
.ss .ans{font-size:36px;min-height:52px;min-width:160px;text-align:center;border-radius:14px;background:#ffffff14;padding:4px 16px;font-variant-numeric:tabular-nums;border:2px solid transparent}
.ss .ans.bad{border-color:#ff6b6b}.ss .ans.good{border-color:#8ef58a}
.ss .bar{width:100%;height:10px;border-radius:99px;background:#ffffff1a;overflow:hidden}.ss .bar i{display:block;height:100%;background:linear-gradient(90deg,#ffd166,#ff7aa2)}
.ss .pad{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;width:100%}
.ss .pad button{font-size:24px;padding:14px 0;border-radius:14px;border:0;background:#ffffff1c;color:#fff;font-weight:700;min-height:52px}
.ss .pad button:active{background:#ffffff33}.ss .pad .go{background:#ffd166;color:#1b1035}
.ss .streak{min-height:24px;font-weight:700;color:#ffd166}`;
document.head.appendChild(style);

const hud = document.createElement('div');
hud.className = 'hud';
const info = document.createElement('span');
info.className = 'pill';
const muteBtn = iconButton('Mute sound', '🔊', () => setMuted(!sound.muted));
hud.append(info, muteBtn);
const root = document.createElement('div');
root.className = 'ss';
root.innerHTML = `<div class="bar" role="progressbar" aria-label="Time left" aria-valuemin="0" aria-valuemax="60"><i></i></div>
<div class="q" aria-live="assertive" aria-atomic="true"></div>
<div class="ans" aria-label="Your answer"></div>
<div class="streak" aria-live="polite"></div>
<div class="pad">${[7, 8, 9, 4, 5, 6, 1, 2, 3].map((n) => `<button data-k="${n}">${n}</button>`).join('')}<button data-k="back" aria-label="Delete">⌫</button><button data-k="0">0</button><button data-k="enter" class="go" aria-label="Submit answer">↵</button></div>`;
app.append(hud, root);
const overlay = new Overlay(app);
const qEl = root.querySelector('.q') as HTMLElement;
const ansEl = root.querySelector('.ans') as HTMLElement;
const barEl = root.querySelector('.bar i') as HTMLElement;
const barWrap = root.querySelector('.bar') as HTMLElement;
const streakEl = root.querySelector('.streak') as HTMLElement;

let questions: sprintsums.Question[] = [];
let answers: sprintsums.SprintAnswer[] = [];
let qi = 0, input = '', running = false, startedAt = 0, streak = 0, score = 0, raf = 0;

function setMuted(m: boolean) { sound.muted = m; muteBtn.textContent = m ? '🔇' : '🔊'; }

function intro() {
  running = false;
  cancelAnimationFrame(raf);
  qEl.textContent = '';
  overlay.show(`${modeTag(sdk.mode)}<h1>Sprint Sums</h1>${progress.summaryHtml()}<p>60 seconds. Answer as many sums as you can. Streaks add bonus points. A wrong answer costs 5 points and keeps the same sum.</p><p><small>Type numbers and press Enter, or use the keypad.</small></p>`, [{ label: 'Start sprint', onClick: begin }]);
}

function begin() {
  questions = sprintsums.questionsFor(sdk.seed, 400);
  answers = []; qi = 0; input = ''; streak = 0; score = 0;
  running = true;
  overlay.hide();
  startedAt = performance.now();
  sdk.start();
  show();
  tick();
}

function show() {
  qEl.textContent = `${questions[qi]!.text} = ?`;
  ansEl.textContent = input;
  info.textContent = `Score ${score}`;
  streakEl.textContent = streak >= 3 ? `🔥 ${streak} in a row` : '';
}

function tick() {
  if (!running) return;
  const t = performance.now() - startedAt;
  const left = Math.max(0, sprintsums.SPRINT_ROUND_MS - t);
  barEl.style.width = `${(left / sprintsums.SPRINT_ROUND_MS) * 100}%`;
  barWrap.setAttribute('aria-valuenow', String(Math.ceil(left / 1000)));
  if (left <= 0) return finish();
  raf = requestAnimationFrame(tick);
}

function submit() {
  if (!running || input === '' || input === '-') return;
  const t = Math.round(performance.now() - startedAt);
  const last = answers[answers.length - 1]?.t ?? 0;
  if (t < last + sprintsums.SPRINT_MIN_ANSWER_MS || t > sprintsums.SPRINT_ROUND_MS) return; // too fast to be valid; ignore
  const value = Number(input);
  answers.push({ q: qi, value, t });
  const r = sprintsums.scoreSprint(sdk.seed, { answers, hints: 0 });
  const correct = value === questions[qi]!.answer;
  score = r.score;
  if (correct) { streak++; qi++; sound.beep(600 + Math.min(streak, 10) * 40, 70, 'triangle'); flash('good'); }
  else { streak = 0; sound.beep(180, 140, 'square', 0.03); flash('bad'); }
  input = '';
  sdk.score(score);
  show();
}

function flash(c: 'good' | 'bad') { ansEl.classList.remove('good', 'bad'); ansEl.classList.add(c); setTimeout(() => ansEl.classList.remove(c), 220); }

function finish() {
  running = false;
  const r = sprintsums.scoreSprint(sdk.seed, { answers, hints: 0 });
  progress.record(r.score);
  sdk.gameOver({ score: r.score, durationMs: Math.round(performance.now() - startedAt), replay: { answers, hints: 0 }, stats: { correct: r.correct, wrong: r.wrong } });
  sound.beep(880, 200, 'triangle');
  overlay.show(`<h1>Time!</h1><div class="big">${r.score}</div><p>${r.correct} correct · ${r.wrong} wrong · best streak ${r.bestStreak}</p>`,
    sdk.embedded ? [] : [{ label: 'Sprint again', onClick: () => { sdk.seed = (Math.random() * 2 ** 32) >>> 0; begin(); } }]);
}

function key(k: string) {
  if (!running) return;
  if (k === 'enter') submit();
  else if (k === 'back') input = input.slice(0, -1);
  else if (/^\d$/.test(k) && input.length < 5) input += k;
  ansEl.textContent = input;
}

root.querySelector('.pad')!.addEventListener('click', (e) => {
  const k = (e.target as HTMLElement).closest('button')?.dataset.k;
  if (k) key(k);
});
window.addEventListener('keydown', (e) => {
  if (/^\d$/.test(e.key)) key(e.key);
  else if (e.key === 'Enter') { e.preventDefault(); key('enter'); }
  else if (e.key === 'Backspace') key('back');
});
// Sprint Sums is a timed round: it does not pause. Hiding the tab ends nothing but keeps the clock honest.
onHidden(() => undefined);

sdk.on('init', (p) => { progress.load(p.save); setMuted(p.muted); sdk.ready(['save', 'mute', 'score', 'replay', 'daily', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements']); intro(); })
  .on('restart', () => intro())
  .on('settings', (p) => { if (p.muted !== undefined) setMuted(p.muted); });
