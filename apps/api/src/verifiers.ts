/**
 * Server-side score integrity. Browser scores are untrusted (charter §17, §37):
 *  - 'verified'   : the server re-simulated the submitted replay and reproduced the score.
 *  - 'plausible'  : the game cannot be replayed; the score passed bounds/plausibility checks.
 *  - rejected     : the submission is inconsistent; it is stored with a reason, never ranked.
 * Rejections are internal signals, never public accusations.
 */
import { crossring, glowworm, lanedodge, numbergarden, orchard, pairbloom, popdrift, prismbreaker, reflex, sprintsums, stackfour, towertactics, trailrunner, wordweave } from '@h5/games-core';

export interface Submission { score: number; durationMs: number; replay?: unknown; assisted?: boolean; stats?: Record<string, number> }
export interface Verdict {
  ok: boolean;
  integrity: 'verified' | 'plausible' | 'unverified';
  score: number;
  assisted: boolean;
  reason?: string;
  /** Facts derived by the server (used for achievements); never taken from client stats. */
  facts: Record<string, number>;
  /** Which separately-ranked variant this run belongs to (PLY-021). */
  variant?: string;
  /** How many hints were used (PLY-020 penalties). */
  hints?: number;
}

type Verifier = (seed: number, s: Submission, elapsedMs: number) => Verdict;

const reject = (reason: string): Verdict => ({ ok: false, integrity: 'unverified', score: 0, assisted: false, reason, facts: {} });

/** Allow small clock skew between client duration and server-observed elapsed time. */
const SKEW_MS = 1500;

const verifiers: Record<string, Verifier> = {
  glowworm(seed, s, elapsed) {
    const r = glowworm.replayGlowworm(seed, s.replay as glowworm.GlowwormReplay);
    if (!r.valid) return reject(`replay invalid: ${r.reason}`);
    if (r.score !== s.score) return reject('score does not match replay');
    // Ticks run at a fixed minimum interval; finishing faster than that is impossible.
    if (elapsed + SKEW_MS < r.minDurationMs * 0.9) return reject('finished faster than the game allows');
    const state = r as glowworm.ReplayResult;
    return { ok: true, integrity: 'verified', score: r.score, assisted: false, facts: { orbs: Math.floor(state.score / 10), ticks: state.ticks, bonus: hasBonus(seed, s.replay as glowworm.GlowwormReplay) } };
  },
  'pair-bloom'(seed, s, elapsed) {
    const r = pairbloom.replayPairBloom(seed, s.replay as pairbloom.PairBloomReplay);
    if (!r.valid) return reject(`replay invalid: ${r.reason}`);
    if (r.score !== s.score) return reject('score does not match replay');
    if (elapsed + SKEW_MS < (r.minDurationMs ?? 0)) return reject('finished faster than humanly plausible');
    const level = (s.replay as pairbloom.PairBloomReplay).level;
    return { ok: true, integrity: 'verified', score: r.score, assisted: r.assisted, variant: level, hints: (s.replay as pairbloom.PairBloomReplay).peeks, facts: { done: r.done ? 1 : 0, misses: r.misses, moves: r.moves, garden: level === 'garden' ? 1 : 0 } };
  },
  'sprint-sums'(seed, s, elapsed) {
    const r = sprintsums.scoreSprint(seed, s.replay as sprintsums.SprintReplay);
    if (!r.valid) return reject(`replay invalid: ${r.reason}`);
    if (r.score !== s.score) return reject('score does not match replay');
    if (elapsed + SKEW_MS < (r.lastT ?? 0)) return reject('answers timestamped after the session ended');
    return { ok: true, integrity: 'verified', score: r.score, assisted: r.assisted, hints: (s.replay as sprintsums.SprintReplay).hints, facts: { correct: r.correct, wrong: r.wrong, bestStreak: r.bestStreak } };
  },
  'reflex-lab'(_seed, s, elapsed) {
    const times = (s.replay as { times?: number[] } | undefined)?.times;
    const r = reflex.scoreReflex(times ?? []);
    if (!r.valid) return reject(r.reason ?? 'invalid');
    if (r.score !== s.score) return reject('score does not match times');
    const sum = (times ?? []).reduce((a, b) => a + b, 0);
    if (elapsed + SKEW_MS < sum) return reject('session shorter than reaction times');
    return { ok: true, integrity: 'plausible', score: r.score, assisted: false, facts: { averageMs: r.averageMs } };
  },
  'orchard-merge'(seed, s, elapsed) {
    const r = orchard.replayOrchard(seed, s.replay as orchard.OrchardReplay);
    if (!r.valid) return reject(`replay invalid: ${r.reason}`);
    if (r.score !== s.score) return reject('score does not match replay');
    if (elapsed + SKEW_MS < r.minDurationMs) return reject('moves faster than humanly plausible');
    return { ok: true, integrity: 'verified', score: r.score, assisted: false, facts: { best: r.best, moves: r.moves } };
  },
  'stack-four'(seed, s, elapsed) {
    const r = stackfour.replayStack(seed, s.replay as stackfour.StackReplay);
    if (!r.valid) return reject(`replay invalid: ${r.reason}`);
    if (r.score !== s.score) return reject('score does not match replay');
    if (elapsed + SKEW_MS < r.minDurationMs) return reject('moves faster than humanly plausible');
    const level = (s.replay as stackfour.StackReplay).level;
    return { ok: true, integrity: 'verified', score: r.score, assisted: false, variant: level, facts: { won: r.winner === 1 ? 1 : 0, hard: level === 'hard' ? 1 : 0, moves: r.playerMoves } };
  },
  // STU-014 originals: every one replays exactly on the server.
  'number-garden'(seed, s, elapsed) {
    const r = numbergarden.replayGarden(seed, s.replay as numbergarden.NgReplay);
    if (!r.valid) return reject(`replay invalid: ${r.reason}`);
    if (r.score !== s.score) return reject('score does not match replay');
    if (elapsed + SKEW_MS < r.minDurationMs) return reject('moves faster than humanly plausible');
    const level = (s.replay as numbergarden.NgReplay).level;
    return { ok: true, integrity: 'verified', score: r.score, assisted: false, variant: level, facts: { solved: 1, slips: r.slips, tricky: level === 'tricky' ? 1 : 0 } };
  },
  'word-weave'(seed, s, elapsed) {
    const r = wordweave.replayWeave(seed, s.replay as wordweave.WwReplay);
    if (!r.valid) return reject(`replay invalid: ${r.reason}`);
    if (r.score !== s.score) return reject('score does not match replay');
    if (elapsed + SKEW_MS < r.minDurationMs) return reject('words faster than humanly plausible');
    return { ok: true, integrity: 'verified', score: r.score, assisted: false, facts: { longest: r.longest, words: r.words } };
  },
  'pop-drift'(seed, s, elapsed) {
    const r = popdrift.replayDrift(seed, s.replay as popdrift.PdReplay);
    if (!r.valid) return reject(`replay invalid: ${r.reason}`);
    if (r.score !== s.score) return reject('score does not match replay');
    if (elapsed + SKEW_MS < r.minDurationMs) return reject('taps faster than humanly plausible');
    return { ok: true, integrity: 'verified', score: r.score, assisted: false, facts: { cleared: r.cleared, left: r.left } };
  },
  'trail-runner'(seed, s, elapsed) {
    const r = trailrunner.replayRun(seed, s.replay as trailrunner.TrReplay);
    if (!r.valid) return reject(`replay invalid: ${r.reason}`);
    if (r.score !== s.score) return reject('score does not match replay');
    if (elapsed + SKEW_MS < r.minDurationMs) return reject('run shorter than its own steps');
    return { ok: true, integrity: 'verified', score: r.score, assisted: false, facts: { distance: r.score } };
  },
  'lane-dodge'(seed, s, elapsed) {
    const r = lanedodge.replayRoad(seed, s.replay as lanedodge.LdReplay);
    if (!r.valid) return reject(`replay invalid: ${r.reason}`);
    if (r.score !== s.score) return reject('score does not match replay');
    if (elapsed + SKEW_MS < r.minDurationMs) return reject('run shorter than its own steps');
    return { ok: true, integrity: 'verified', score: r.score, assisted: false, facts: { seconds: Math.floor(r.steps / 60) } };
  },
  'cross-and-ring'(seed, s, elapsed) {
    const r = crossring.replayCross(seed, s.replay as crossring.CrReplay);
    if (!r.valid) return reject(`replay invalid: ${r.reason}`);
    if (r.score !== s.score) return reject('score does not match replay');
    if (elapsed + SKEW_MS < r.minDurationMs) return reject('moves faster than humanly plausible');
    const level = (s.replay as crossring.CrReplay).level;
    return { ok: true, integrity: 'verified', score: r.score, assisted: false, variant: level, facts: { wins: r.wins, hardUnbeaten: level === 'hard' && r.wins + (r.draws ?? 0) === crossring.CR_ROUNDS ? 1 : 0 } };
  },
  'tower-tactics'(seed, s, elapsed) {
    const r = towertactics.replayTowers(seed, s.replay as towertactics.TtReplay);
    if (!r.valid) return reject(`replay invalid: ${r.reason}`);
    if (r.score !== s.score) return reject('score does not match replay');
    if (elapsed + SKEW_MS < r.minDurationMs) return reject('moves faster than humanly plausible');
    const level = (s.replay as towertactics.TtReplay).level;
    return { ok: true, integrity: 'verified', score: r.score, assisted: false, variant: level, facts: { won: r.won, hard: level === 'hard' ? 1 : 0 } };
  },
  'prism-breaker'(_seed, s, elapsed) {
    const rp = s.replay as { levelsCleared?: number; startLevel?: number } | undefined;
    const levelsCleared = rp?.levelsCleared;
    const startAt = rp?.startLevel === undefined ? 0 : rp.startLevel - 1;
    if (!Number.isInteger(levelsCleared) || levelsCleared! < 0 || levelsCleared! > 50) return reject('missing level count');
    if (!Number.isInteger(startAt) || startAt < 0 || startAt > 50) return reject('bad start level');
    if (s.score > prismbreaker.pbMaxScoreFor(levelsCleared!, startAt)) return reject('score exceeds level maximum');
    // A level cannot be cleared in under ~8 seconds of ball travel.
    if (elapsed + SKEW_MS < levelsCleared! * 8000) return reject('levels cleared implausibly fast');
    return { ok: true, integrity: 'plausible', score: s.score, assisted: false, facts: { levelsCleared: levelsCleared! } };
  },
};

function hasBonus(seed: number, replay: glowworm.GlowwormReplay): number {
  const st = glowworm.createGlowworm(seed);
  let ti = 0;
  while (st.alive && st.tick < replay.ticks) {
    const t = replay.turns[ti];
    let turn: glowworm.Dir | undefined;
    if (t && t[0] === st.tick) { turn = t[1]; ti++; }
    const before = st.score;
    glowworm.stepGlowworm(st, turn);
    if (st.score - before >= 30) return 1;
  }
  return 0;
}

export function verifySubmission(gameSlug: string, verification: string, seed: number, s: Submission, elapsedMs: number, minDurationMs: number): Verdict {
  if (s.durationMs > elapsedMs + SKEW_MS) return reject('reported duration exceeds session time');
  if (elapsedMs < minDurationMs) return reject('session shorter than the minimum duration');
  const v = verifiers[gameSlug];
  if (v) {
    try { return v(seed, s, elapsedMs); } catch { return reject('replay malformed'); }
  }
  // Unknown/third-party games: we cannot verify; keep the score as personal only.
  if (verification === 'none') return { ok: true, integrity: 'unverified', score: s.score, assisted: !!s.assisted, facts: {} };
  return reject('no verifier registered for this game');
}
