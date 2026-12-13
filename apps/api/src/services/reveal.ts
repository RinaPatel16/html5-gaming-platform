/**
 * Server-revealed hidden information (SCR-013). For games with the 'server-reveal' capability the client
 * never receives the seed, so it cannot work out the layout. Each card face is revealed by the server
 * only when the card is flipped, and every flip is logged so the final replay must match it exactly.
 */
import { pairbloom } from '@h5/games-core';

export interface RevealLog { variant?: string; flips: number[]; peeks: number }
export type RevealFaces = { index: number; face: number }[];
export class RevealError extends Error {}

interface RevealGame {
  flip(seed: number, log: RevealLog, variant: string, index: number): RevealFaces;
  peek(seed: number, log: RevealLog, variant: string): RevealFaces;
}

const MAX_FLIPS = 2000;

function pairBloomState(seed: number, variant: string, flips: number[]) {
  if (!(variant in pairbloom.PAIRBLOOM_PAIRS)) throw new RevealError('Unknown garden size');
  const st = pairbloom.createPairBloom(seed, variant as pairbloom.PairBloomLevel);
  for (const f of flips) if (pairbloom.flip(st, f) === 'invalid') throw new RevealError('Reveal log is inconsistent');
  return st;
}

const games: Record<string, RevealGame> = {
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
  return faces;
}

/** At finish, the submitted replay must be exactly the run the server revealed. */
export function replayMatchesLog(slug: string, log: RevealLog, replay: unknown): boolean {
  if (slug !== 'pair-bloom') return false;
  const r = replay as Partial<pairbloom.PairBloomReplay> | null;
  return !!r && r.level === log.variant && Array.isArray(r.flips) && r.flips.length === log.flips.length
    && r.flips.every((f, i) => f === log.flips[i]) && r.peeks === log.peeks;
}
