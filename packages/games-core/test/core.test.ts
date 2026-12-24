import { describe, expect, it } from 'vitest';
import { mulberry32, dailySeed, shuffle } from '../src/rng';
import { createGlowworm, stepGlowworm, replayGlowworm, type Dir } from '../src/glowworm';
import { createDeck, createPairBloom, flip, replayPairBloom } from '../src/pairbloom';
import { questionsFor, scoreSprint } from '../src/sprintsums';
import { scoreReflex, reflexDelays } from '../src/reflex';
import { createPB, launch, stepPB, levelMaxScore, pbMaxScoreFor } from '../src/prismbreaker';

describe('rng', () => {
  it('is deterministic per seed', () => {
    const a = mulberry32(42), b = mulberry32(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
  it('daily seeds differ by game and date', () => {
    expect(dailySeed('x', '2026-12-11')).not.toBe(dailySeed('x', '2026-12-12'));
    expect(dailySeed('x', '2026-12-11')).not.toBe(dailySeed('y', '2026-12-11'));
  });
  it('shuffle keeps all items', () => {
    expect(shuffle(mulberry32(1), [1, 2, 3, 4, 5]).sort()).toEqual([1, 2, 3, 4, 5]);
  });
});

/** Plays Glowworm with a simple greedy bot, recording turns, to produce a realistic replay. */
function botGame(seed: number, maxTicks = 3000) {
  const s = createGlowworm(seed);
  const turns: [number, Dir][] = [];
  while (s.alive && s.tick < maxTicks) {
    const h = s.body[0]!;
    const opp: Record<Dir, Dir> = { U: 'D', D: 'U', L: 'R', R: 'L' };
    const vec: Record<Dir, [number, number]> = { U: [0, -1], D: [0, 1], L: [-1, 0], R: [1, 0] };
    const prefs: Dir[] = [];
    if (s.orb.x > h.x) prefs.push('R'); if (s.orb.x < h.x) prefs.push('L');
    if (s.orb.y > h.y) prefs.push('D'); if (s.orb.y < h.y) prefs.push('U');
    prefs.push(s.dir, 'U', 'D', 'L', 'R');
    const safe = (d: Dir) => {
      const nx = h.x + vec[d][0], ny = h.y + vec[d][1];
      return d !== opp[s.dir] && nx >= 0 && ny >= 0 && nx < 20 && ny < 20 && !s.body.slice(0, -1).some((p) => p.x === nx && p.y === ny);
    };
    const want: Dir = prefs.find(safe) ?? s.dir;
    const turn = want !== s.dir ? want : undefined;
    if (turn) turns.push([s.tick, turn]);
    stepGlowworm(s, turn);
  }
  return { s, replay: { turns, ticks: s.tick } };
}

describe('glowworm', () => {
  it('replay reproduces the exact score', () => {
    const { s, replay } = botGame(7);
    expect(s.score).toBeGreaterThan(0);
    const r = replayGlowworm(7, replay);
    expect(r.valid).toBe(true);
    expect(r.score).toBe(s.score);
    expect(r.minDurationMs).toBeGreaterThan(0);
  });
  it('a different seed does not reproduce the score', () => {
    const { s, replay } = botGame(7);
    const r = replayGlowworm(8, replay);
    expect(r.valid && r.score === s.score && r.ticks === s.tick).toBe(false);
  });
  it('rejects malformed replays', () => {
    expect(replayGlowworm(1, { turns: [[0, 'X' as Dir]], ticks: 5 }).valid).toBe(false);
    expect(replayGlowworm(1, { turns: [], ticks: -1 }).valid).toBe(false);
  });
  it('dies on wall hit', () => {
    const s = createGlowworm(1);
    for (let i = 0; i < 30 && s.alive; i++) stepGlowworm(s);
    expect(s.alive).toBe(false);
  });
  it('cannot reverse into itself', () => {
    const s = createGlowworm(1);
    stepGlowworm(s, 'L');
    expect(s.dir).toBe('R');
  });
});

describe('pairbloom', () => {
  it('deck has exact pairs', () => {
    const d = createDeck(3, 'bloom');
    expect(d).toHaveLength(20);
    const counts = new Map<number, number>();
    d.forEach((g) => counts.set(g, (counts.get(g) ?? 0) + 1));
    expect([...counts.values()].every((c) => c === 2)).toBe(true);
  });
  it('perfect play scores and replays identically', () => {
    const s = createPairBloom(11, 'sprout');
    const flips: number[] = [];
    const seen = new Set<number>();
    s.deck.forEach((g, i) => {
      if (seen.has(i)) return;
      const j = s.deck.findIndex((h, k) => k !== i && h === g);
      seen.add(i); seen.add(j);
      flips.push(i, j);
      flip(s, i); flip(s, j);
    });
    expect(s.done).toBe(true);
    expect(s.misses).toBe(0);
    const r = replayPairBloom(11, { level: 'sprout', flips, peeks: 0 });
    expect(r.valid).toBe(true);
    expect(r.score).toBe(s.score);
    expect(r.assisted).toBe(false);
  });
  it('marks hint use as assisted and rejects invalid flips', () => {
    expect(replayPairBloom(1, { level: 'sprout', flips: [], peeks: 1 }).assisted).toBe(true);
    expect(replayPairBloom(1, { level: 'sprout', flips: [99], peeks: 0 }).valid).toBe(false);
  });
});

describe('sprintsums', () => {
  it('questions are deterministic and integer', () => {
    const q = questionsFor(5, 40);
    expect(questionsFor(5, 40)).toEqual(q);
    q.forEach((x) => expect(Number.isInteger(x.answer)).toBe(true));
  });
  it('scores correct and wrong answers', () => {
    const q = questionsFor(5, 3);
    const r = scoreSprint(5, { hints: 0, answers: [
      { q: 0, value: q[0]!.answer, t: 1000 },
      { q: 1, value: q[1]!.answer + 1, t: 2000 },
      { q: 1, value: q[1]!.answer, t: 3000 },
    ] });
    expect(r.valid).toBe(true);
    expect(r.correct).toBe(2);
    expect(r.wrong).toBe(1);
    expect(r.score).toBe(15);
  });
  it('rejects superhuman or out-of-order answers', () => {
    const q = questionsFor(5, 3);
    expect(scoreSprint(5, { hints: 0, answers: [{ q: 0, value: q[0]!.answer, t: 100 }] }).valid).toBe(false);
    expect(scoreSprint(5, { hints: 0, answers: [{ q: 2, value: 0, t: 1000 }] }).valid).toBe(false);
    expect(scoreSprint(5, { hints: 0, answers: [{ q: 0, value: q[0]!.answer, t: 70000 }] }).valid).toBe(false);
  });
});

describe('reflex', () => {
  it('scores plausible times and rejects false starts', () => {
    expect(reflexDelays(1)).toHaveLength(5);
    expect(scoreReflex([250, 260, 270, 280, 290]).valid).toBe(true);
    expect(scoreReflex([50, 260, 270, 280, 290]).valid).toBe(false);
    expect(scoreReflex([250]).valid).toBe(false);
  });
});

describe('prismbreaker', () => {
  it('ball breaks bricks and scores within the level maximum', () => {
    const s = createPB(0);
    launch(s);
    for (let i = 0; i < 120 * 60 && !s.over && !s.won; i++) stepPB(s, s.ball.x); // perfect-tracking paddle
    expect(s.score).toBeGreaterThan(0);
    expect(s.score).toBeLessThanOrEqual(levelMaxScore(0));
    expect(pbMaxScoreFor(1)).toBeGreaterThan(levelMaxScore(0));
  });
  it('loses a life when the ball falls', () => {
    const s = createPB(0);
    launch(s);
    for (let i = 0; i < 120 * 10 && s.lives === 3; i++) stepPB(s, 0);
    expect(s.lives).toBe(2);
  });
});

import { creations } from '../src/index';
describe('player creations (STU-011, STU-013)', () => {
  it('accepts a valid Prism Breaker level and refuses bad grids', () => {
    expect(creations.checkLevel({ rows: ['11111111', '.P....P.'] }).ok).toBe(true);
    expect(creations.checkLevel({ rows: ['........'] })).toMatchObject({ ok: false, error: 'Add at least one brick' });
    expect(creations.checkLevel({ rows: ['1111111'] }).ok).toBe(false);
    expect(creations.checkLevel({ rows: ['1111111X'] }).ok).toBe(false);
    expect(creations.checkLevel({ rows: Array(9).fill('11111111') }).ok).toBe(false);
    expect(creations.checkLevel({ rows: ['PPPPPPPP', 'PPPPPPPP'] }).ok).toBe(false);
  });
  it('accepts template settings only, with plain bounded text', () => {
    expect(creations.checkMini({ template: 'catch', theme: 'ocean', good: 'star', bad: 'drop', speed: 3, seconds: 30 }).ok).toBe(true);
    expect(creations.checkMini({ template: 'catch', theme: 'ocean', good: 'star', bad: 'star', speed: 3, seconds: 30 }).ok).toBe(false);
    expect(creations.checkMini({ template: 'script', theme: 'ocean' }).ok).toBe(false);
    const quiz = { template: 'quiz', theme: 'forest', secondsPerQuestion: 10, questions: [{ q: 'Which is a fruit?', answers: ['Apple', 'Brick'], correct: 0 }] };
    expect(creations.checkMini(quiz).ok).toBe(true);
    expect(creations.checkMini({ ...quiz, questions: [{ q: '<img src=x>', answers: ['a', 'b'], correct: 0 }] }).ok).toBe(false);
    expect(creations.checkMini({ ...quiz, questions: [{ q: 'Q', answers: ['a', 'b'], correct: 2 }] }).ok).toBe(false);
    expect(creations.creationText('mini', quiz as never)).toContain('Apple');
  });
});
