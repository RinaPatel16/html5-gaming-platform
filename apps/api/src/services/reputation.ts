import type pg from 'pg';

/**
 * Bounded trust score from 0 to 1 (SOC-019), used to weight community votes so new or throwaway accounts can't swing
 * a result. It grows slowly with account age, verified play and helpful reviews, and drops with removed content.
 * Under-16s, child profiles, guests and recently suspended accounts are not eligible to vote at all.
 */
export interface Reputation { score: number; eligible: boolean; reasons: string[] }
export async function reputation(db: pg.Pool | pg.PoolClient, userId: string): Promise<Reputation> {
  const u = (await db.query(`SELECT kind, age_band, managed_by, email_verified_at, created_at, suspended_at,
      (SELECT count(*)::int FROM game_sessions s WHERE s.user_id=u.id AND s.status='finished' AND s.integrity IN ('verified','plausible')) AS runs,
      (SELECT COALESCE(sum(helpful),0)::int FROM game_reviews r WHERE r.user_id=u.id AND r.status='visible') AS helpful,
      (SELECT count(*)::int FROM game_reviews r WHERE r.user_id=u.id AND r.status='removed') + (SELECT count(*)::int FROM forum_posts p WHERE p.author_id=u.id AND p.status='removed') AS removed
    FROM users u WHERE u.id=$1 AND u.deleted_at IS NULL`, [userId])).rows[0];
  const reasons: string[] = [];
  if (!u) return { score: 0, eligible: false, reasons: ['no account'] };
  if (u.kind !== 'player') reasons.push('needs a full account');
  if (u.managed_by) reasons.push('child profiles do not vote');
  if (u.age_band === 'under-13' || u.age_band === '13-15') reasons.push('voting is for players 16 and over');
  if (!u.email_verified_at) reasons.push('confirm your email address first');
  if (u.suspended_at && new Date(u.suspended_at).getTime() > Date.now() - 90 * 86400_000) reasons.push('recently suspended');
  const days = (Date.now() - new Date(u.created_at).getTime()) / 86400_000;
  const score = Math.max(0, Math.min(1,
    0.15 + Math.min(1, days / 90) * 0.35 + Math.min(1, u.runs / 30) * 0.35 + Math.min(1, u.helpful / 10) * 0.15 - u.removed * 0.25));
  return { score: Math.round(score * 100) / 100, eligible: reasons.length === 0, reasons };
}
