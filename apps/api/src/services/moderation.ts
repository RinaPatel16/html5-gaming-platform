import type pg from 'pg';
import { grantItem } from './liveops';

/**
 * Text screening for community posts (SOC-013, GD-015, SOC-014). Nothing is silently rewritten: an item is either
 * published, or held for a moderator with the reasons recorded. Under-16s are always pre-moderated (child safety),
 * and anything that looks like contact details or a link is held for everyone so personal info is not shared.
 */
const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|gg|me|ly|co|xyz|app)\b)/i;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE = /(\+?\d[\d\s().-]{7,}\d)/;
const HANDLE = /\b(snap(chat)?|insta(gram)?|discord|whats ?app|telegram|tiktok|kik)\b/i;
// A short list of strong profanity and slur stems; matches are held for review, never auto-published.
const STRONG = /\b(fuck|shit|cunt|bitch|asshole|bastard|slut|whore|nigg|fag|retard|kys)\w*/i;

export interface Screen { hold: boolean; reasons: string[] }
export function screenText(text: string, opts: { under16: boolean }): Screen {
  const reasons: string[] = [];
  if (opts.under16) reasons.push('under-16 pre-moderation');
  if (LINK.test(text)) reasons.push('link');
  if (EMAIL.test(text)) reasons.push('email address');
  if (PHONE.test(text)) reasons.push('phone number');
  if (HANDLE.test(text)) reasons.push('contact handle');
  if (STRONG.test(text)) reasons.push('strong language');
  return { hold: reasons.length > 0, reasons };
}

export async function isUnder16(db: pg.Pool | pg.PoolClient, userId: string) {
  return (await db.query<{ age_band: string | null }>('SELECT age_band FROM users WHERE id=$1', [userId])).rows[0]?.age_band === '13-15';
}

/** Contributor badges (SOC-015): checked after community actions. Idempotent through the item ledger. */
export async function checkContributorBadges(tx: pg.PoolClient, userId: string): Promise<string[]> {
  const r = (await tx.query<{ reviews: number; helpful: number; posts: number; planned: number }>(`SELECT
      (SELECT count(*)::int FROM game_reviews WHERE user_id=$1 AND status='visible') AS reviews,
      (SELECT COALESCE(sum(helpful),0)::int FROM game_reviews WHERE user_id=$1 AND status='visible') AS helpful,
      (SELECT count(*)::int FROM forum_posts WHERE author_id=$1 AND status='visible') + (SELECT count(*)::int FROM forum_threads WHERE author_id=$1 AND status='visible') AS posts,
      (SELECT count(*)::int FROM feature_ideas WHERE author_id=$1 AND status IN ('planned','done')) AS planned`, [userId])).rows[0]!;
  const due: [string, boolean][] = [['badge-first-review', r.reviews >= 1], ['badge-helpful-reviewer', r.helpful >= 5], ['badge-forum-regular', r.posts >= 10], ['badge-idea-planned', r.planned >= 1]];
  const granted: string[] = [];
  for (const [id, ok] of due) if (ok && (await grantItem(tx, userId, id, `contributor:${id}`))) granted.push(id);
  return granted;
}
