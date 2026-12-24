import { GAMES_ORIGIN } from '@/lib/config';

/** Player creations (STU-011, STU-013): which game plays each kind, and what it may do. */
export const CREATION_PLAYERS = {
  level: { slug: 'prism-breaker', title: 'Prism Breaker', entryUrl: `${GAMES_ORIGIN}/prism-breaker/index.html` },
  mini: { slug: 'mini-maker', title: 'Mini game', entryUrl: `${GAMES_ORIGIN}/mini-maker/index.html` },
} as const;
/** No cloud save: a creation run never touches the player's progress in the game. */
export const CREATION_CAPS = ['pause', 'mute', 'score', 'practice', 'keyboard', 'touch', 'reduced-motion'];
export const STATUS_TEXT: Record<string, string> = { private: 'Only you', pending: 'Waiting for a moderator', approved: 'Public', rejected: 'Not published', hidden: 'Hidden by a moderator' };
export interface MyCreation { id: string; kind: 'level' | 'mini'; title: string; status: string; decision_reason: string | null; plays: number; config: unknown }
