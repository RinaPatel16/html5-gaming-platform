/**
 * Reflex Lab — original reaction-time test. Five rounds; delays come from the seed.
 * Reaction times are client-measured, so results are plausibility-checked only (never "verified").
 */
import { mulberry32 } from './rng';

export const REFLEX_ROUNDS = 5;
export const REFLEX_MIN_HUMAN_MS = 100; // faster than this counts as anticipation (false start)

export function reflexDelays(seed: number): number[] {
  const rng = mulberry32(seed);
  return Array.from({ length: REFLEX_ROUNDS }, () => 1200 + Math.floor(rng() * 2800));
}

export function scoreReflex(times: number[]): { valid: boolean; score: number; averageMs: number; reason?: string } {
  if (!Array.isArray(times) || times.length !== REFLEX_ROUNDS || times.some((t) => !Number.isFinite(t) || t < 0 || t > 5000)) {
    return { valid: false, score: 0, averageMs: 0, reason: 'malformed times' };
  }
  if (times.some((t) => t < REFLEX_MIN_HUMAN_MS)) return { valid: false, score: 0, averageMs: 0, reason: 'false start' };
  const averageMs = Math.round(times.reduce((a, b) => a + b, 0) / times.length);
  const score = times.reduce((sum, t) => sum + Math.max(0, 600 - Math.round(t)), 0);
  return { valid: true, score, averageMs };
}
