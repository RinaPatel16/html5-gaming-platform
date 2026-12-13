/**
 * Server-revealed hidden information (SCR-013). For games with the 'server-reveal' capability the client
 * never receives the seed, so it cannot work out the layout. Each card face is revealed by the server
 * only when the card is flipped, and every flip is logged so the final replay must match it exactly.
 */
import { minemeadow, pairbloom } from '@h5/games-core';
import type { Verdict } from '../verifiers';

/** t0/t1: server times (ms) of the first and latest reveal, so timed games are timed by the server. */
export interface RevealLog { variant?: string; flips: number[]; peeks: number; t0?: number; t1?: number }
export type RevealFaces = { index: number; face: number }[];
export class RevealError extends Error {}

interface RevealGame {
  flip(seed: number, log: RevealLog, variant: string, index: number): RevealFaces;
  peek(seed: number, log: RevealLog, variant: string): RevealFaces;
  /** Games whose whole run lives in the reveal log are scored from it at finish (the client's numbers are ignored). */
  verdict?(seed: number, log: RevealLog): Verdict;
}

function meadowState(seed: number, variant: string, opens: number[]) {
  if (!(variant in minemeadow.MEADOW)) throw new RevealError('Unknown meadow size');
  const st = minemeadow.createMeadow(variant as minemeadow.MeadowSize);
  for (const o of opens) if (!minemeadow.openPatch(st, seed, o)) throw new RevealError('Reveal log is inconsistent');
  return st;
}

const MAX_FLIPS = 2000;

function pairBloomState(seed: number, variant: string, flips: number[]) {
  if (!(variant in pairbloom.PAIRBLOOM_PAIRS)) throw new RevealError('Unknown garden size');
  const st = pairbloom.createPairBloom(seed, variant as pairbloom.PairBloomLevel);
  for (const f of flips) if (pairbloom.flip(st, f) === 'invalid') throw new RevealError('Reveal log is inconsistent');
  return st;
}

const games: Record<string, RevealGame> = {
  'mine-meadow': {
    flip(seed, log, variant, index) {
      if (log.flips.length >= MAX_FLIPS) throw new RevealError('Too many moves');
      const st = meadowState(seed, variant, log.flips);
      const opened = minemeadow.openPatch(st, seed, index);
      if (!opened) throw new RevealError('That patch cannot be opened');
      log.flips.push(index);
      // When the run ends, show every thistle so the player sees the whole meadow.
      const shown = st.lost || st.won ? st.field!.flatMap((v, i) => (opened.includes(i) || v === minemeadow.THISTLE ? [i] : [])) : opened;
      return shown.map((i) => ({ index: i, face: st.field![i]! }));
    },
    peek() { throw new RevealError('Mine Meadow has no hints'); },
    verdict(seed, log): Verdict {
      const variant = log.variant ?? 'small';
      const st = meadowState(seed, variant, log.flips);
      const seconds = log.t0 && log.t1 ? (log.t1 - log.t0) / 1000 : 0;
      if (st.won && seconds * 1000 < (log.flips.length - 1) * 80) return { ok: false, integrity: 'unverified', score: 0, assisted: false, facts: {}, reason: 'moves faster than humanly plausible' };
      return { ok: true, integrity: 'verified', score: minemeadow.meadowScore(st, seconds), assisted: false, variant, hints: 0,
        facts: { won: st.won ? 1 : 0, large: variant === 'large' ? 1 : 0, seconds: Math.floor(seconds), opens: log.flips.length } };
    },
  },
  'pair-bloom': {
    flip(seed, log, variant, index) {
      if (log.flips.length >= MAX_FLIPS) throw new RevealError('Too many flips');
      const st = pairBloomState(seed, variant, log.flips);
      if (pairbloom.flip(st, index) === 'invalid') throw new RevealError('That card cannot be flipped');
      log.flips.push(index);
      return [{ index, face: st.deck[index]! }];
    },
    peek(seed, log, variant) {
      const st = pairBloomState(seed, variant, log.flips);
      if (st.done) throw new RevealError('The round is over');
      log.peeks++;
      return st.deck.flatMap((face, index) => (st.matched[index] ? [] : [{ index, face }]));
    },
  },
};

export const supportsReveal = (slug: string) => slug in games;

/** Apply one reveal to the log (mutated in place) and return the faces the player may now see. */
export function reveal(slug: string, seed: number, log: RevealLog, variant: string, action: 'flip' | 'peek', index?: number): RevealFaces {
  const g = games[slug];
  if (!g) throw new RevealError('This game does not use server reveals');
  if (log.variant && log.variant !== variant) throw new RevealError('This run already started on another variant');
  const faces = action === 'flip' ? g.flip(seed, log, variant, index ?? -1) : g.peek(seed, log, variant);
  log.variant = variant;
  const now = Date.now();
  log.t0 ??= now;
  log.t1 = now;
  return faces;
}

/** For games scored entirely from the reveal log, the server's own verdict. */
export function logVerdict(slug: string, seed: number, log: RevealLog): Verdict | null {
  const g = games[slug];
  if (!g?.verdict) return null;
  if (!log.flips.length) return { ok: false, integrity: 'unverified', score: 0, assisted: false, facts: {}, reason: 'nothing was played' };
  return g.verdict(seed, log);
}

/** At finish, the submitted replay must be exactly the run the server revealed. */
export function replayMatchesLog(slug: string, log: RevealLog, replay: unknown): boolean {
  if (slug !== 'pair-bloom') return false;
  const r = replay as Partial<pairbloom.PairBloomReplay> | null;
  return !!r && r.level === log.variant && Array.isArray(r.flips) && r.flips.length === log.flips.length
    && r.flips.every((f, i) => f === log.flips[i]) && r.peeks === log.peeks;
}
