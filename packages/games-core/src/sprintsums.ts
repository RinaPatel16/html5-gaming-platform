/**
 * Sprint Sums — original 60-second mental-arithmetic sprint. Questions derive from a seed;
 * the score is recomputed from the submitted answers.
 */
import { mulberry32, randInt, type Rng } from './rng';

export const SPRINT_ROUND_MS = 60_000;
export const SPRINT_MIN_ANSWER_MS = 250;

export interface Question { a: number; b: number; op: '+' | '-' | '×' | '÷'; answer: number; text: string }

function makeQuestion(rng: Rng, index: number): Question {
  const tier = Math.min(4, Math.floor(index / 6)); // ramps every 6 questions
  const ops: Question['op'][] = tier === 0 ? ['+'] : tier === 1 ? ['+', '-'] : ['+', '-', '×', '÷'];
  const op = ops[randInt(rng, 0, ops.length - 1)]!;
  const max = [10, 20, 50, 99, 199][tier]!;
  let a: number, b: number, answer: number;
  switch (op) {
    case '+': a = randInt(rng, 1, max); b = randInt(rng, 1, max); answer = a + b; break;
    case '-': a = randInt(rng, 1, max); b = randInt(rng, 1, a); answer = a - b; break;
    case '×': a = randInt(rng, 2, 5 + tier * 2); b = randInt(rng, 2, 12); answer = a * b; break;
    default: b = randInt(rng, 2, 9 + tier); answer = randInt(rng, 2, 12); a = b * answer; break;
  }
  return { a, b, op, answer, text: `${a} ${op} ${b}` };
}

export function questionsFor(seed: number, count: number): Question[] {
  const rng = mulberry32(seed);
  return Array.from({ length: count }, (_, i) => makeQuestion(rng, i));
}

export interface SprintAnswer { q: number; value: number; t: number } // t = ms since round start
export interface SprintReplay { answers: SprintAnswer[]; hints: number }

export function scoreSprint(seed: number, r: SprintReplay) {
  const bad = (reason: string) => ({ valid: false as const, reason, score: 0, correct: 0, wrong: 0, bestStreak: 0, assisted: false });
  if (!r || !Array.isArray(r.answers) || r.answers.length > 400 || !Number.isInteger(r.hints) || r.hints < 0) return bad('malformed replay');
  const qs = questionsFor(seed, r.answers.length + 1);
  let score = 0, correct = 0, wrong = 0, streak = 0, bestStreak = 0, lastT = 0, expectedQ = 0;
  for (const ans of r.answers) {
    if (!Number.isInteger(ans.q) || !Number.isFinite(ans.value) || !Number.isFinite(ans.t)) return bad('malformed answer');
    if (ans.q !== expectedQ) return bad('out-of-order answer');
    if (ans.t < lastT + SPRINT_MIN_ANSWER_MS || ans.t > SPRINT_ROUND_MS) return bad('implausible timing');
    lastT = ans.t;
    const q = qs[ans.q]!;
    if (ans.value === q.answer) {
      correct++; streak++; bestStreak = Math.max(bestStreak, streak);
      score += 10 + Math.min(streak - 1, 10) * 2;
      expectedQ++;
    } else {
      wrong++; streak = 0; score = Math.max(0, score - 5);
      // A wrong answer stays on the same question.
    }
  }
  return { valid: true as const, score, correct, wrong, bestStreak, assisted: r.hints > 0, lastT };
}
