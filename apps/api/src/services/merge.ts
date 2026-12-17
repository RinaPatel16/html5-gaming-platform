import type pg from 'pg';
import { rewardedSessionsToday } from './rewards';
import { rewardRules } from './settings';

/**
 * Merge a guest profile into a player account (charter §14, GAP-P06).
 * Rules: never overwrite better account data; union favourites/achievements; move play history
 * and ledger entries; keep the newer save; then soft-delete the guest.
 */
export async function mergeGuestInto(tx: pg.PoolClient, guestId: string, playerId: string) {
  const guest = await tx.query("SELECT id FROM users WHERE id=$1 AND kind='guest' AND deleted_at IS NULL FOR UPDATE", [guestId]);
  if (!guest.rowCount) return { favourites: 0, sessions: 0, achievements: 0, xp: 0 };
  const fav = await tx.query('INSERT INTO favourites(user_id,game_id,created_at) SELECT $2, game_id, created_at FROM favourites WHERE user_id=$1 ON CONFLICT DO NOTHING', [guestId, playerId]);
  await tx.query(
    `INSERT INTO recent_plays(user_id,game_id,last_played_at,plays) SELECT $2, game_id, last_played_at, plays FROM recent_plays WHERE user_id=$1
     ON CONFLICT (user_id,game_id) DO UPDATE SET last_played_at=GREATEST(recent_plays.last_played_at, EXCLUDED.last_played_at), plays=recent_plays.plays+EXCLUDED.plays`, [guestId, playerId]);
  await tx.query(
    `INSERT INTO saves(user_id,game_id,slot,label,data,version,updated_at) SELECT $2, game_id, slot, label, data, version, updated_at FROM saves WHERE user_id=$1
     ON CONFLICT (user_id,game_id,slot) DO UPDATE SET data=EXCLUDED.data, version=saves.version+1, updated_at=EXCLUDED.updated_at
     WHERE EXCLUDED.updated_at > saves.updated_at`, [guestId, playerId]);
  // Reward ledger clean-up BEFORE anything moves (independent review findings H2):
  //  - achievement XP the account already earned must not be counted twice;
  //  - daily XP for a daily the account already played is dropped with the demoted attempt;
  //  - guest session XP earned today is limited by what is left of the account's daily cap.
  await tx.query(`DELETE FROM reward_ledger l USING user_achievements pa
    WHERE l.user_id=$1 AND l.reason='achievement' AND pa.user_id=$2 AND l.idempotency_key = 'ach:' || $1::text || ':' || pa.achievement_id`, [guestId, playerId]);
  await tx.query(`DELETE FROM reward_ledger l USING game_sessions g, games gm, game_sessions p
    WHERE l.user_id=$1 AND l.reason='daily' AND g.user_id=$1 AND g.mode='daily' AND gm.id=g.game_id
      AND p.user_id=$2 AND p.mode='daily' AND p.game_id=g.game_id AND p.daily_date=g.daily_date
      AND l.idempotency_key = 'daily:' || $1::text || ':' || gm.slug || ':' || to_char(g.daily_date, 'YYYY-MM-DD')`, [guestId, playerId]);
  //  - once-per-day and once-per-period rewards (visit, featured bonus, quests) the account already has are not paid twice.
  await tx.query(`DELETE FROM reward_ledger l WHERE l.user_id=$1 AND l.reason IN ('visit','featured') AND EXISTS (
      SELECT 1 FROM reward_ledger p WHERE p.user_id=$2 AND p.reason=l.reason AND split_part(p.idempotency_key, ':', 3) = split_part(l.idempotency_key, ':', 3))`, [guestId, playerId]);
  await tx.query(`DELETE FROM reward_ledger l USING quest_claims pq
    WHERE l.user_id=$1 AND l.reason='quest' AND pq.user_id=$2 AND l.idempotency_key = 'quest:' || $1::text || ':' || pq.quest_id || ':' || pq.period_key`, [guestId, playerId]);
  await tx.query('INSERT INTO quest_claims(user_id,quest_id,period_key,xp,claimed_at) SELECT $2, quest_id, period_key, xp, claimed_at FROM quest_claims WHERE user_id=$1 ON CONFLICT DO NOTHING', [guestId, playerId]);
  await tx.query('DELETE FROM quest_claims WHERE user_id=$1', [guestId]);
  await tx.query('UPDATE notifications SET user_id=$2 WHERE user_id=$1', [guestId, playerId]);
  await tx.query('INSERT INTO game_ratings(user_id,game_id,value,updated_at) SELECT $2, game_id, value, updated_at FROM game_ratings WHERE user_id=$1 ON CONFLICT DO NOTHING', [guestId, playerId]);
  await tx.query('DELETE FROM game_ratings WHERE user_id=$1', [guestId]);
  const playerToday = await rewardedSessionsToday(tx, playerId);
  await tx.query(`DELETE FROM reward_ledger WHERE id IN (
      SELECT id FROM reward_ledger WHERE user_id=$1 AND reason='session' AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
      ORDER BY created_at ASC OFFSET $2)`, [guestId, Math.max(0, rewardRules.sessionsPerDay - playerToday)]);
  // Daily attempts: if both played the same daily, keep the account's attempt and demote the guest's to practice.
  await tx.query(
    `UPDATE game_sessions g SET mode='practice', daily_date=NULL WHERE g.user_id=$1 AND g.mode='daily'
     AND EXISTS (SELECT 1 FROM game_sessions p WHERE p.user_id=$2 AND p.mode='daily' AND p.game_id=g.game_id AND p.daily_date=g.daily_date)`, [guestId, playerId]);
  const sessions = await tx.query('UPDATE game_sessions SET user_id=$2 WHERE user_id=$1', [guestId, playerId]);
  await tx.query('UPDATE challenges SET creator_id=$2 WHERE creator_id=$1', [guestId, playerId]);
  const ach = await tx.query('INSERT INTO user_achievements(user_id,achievement_id,session_id,unlocked_at) SELECT $2, achievement_id, session_id, unlocked_at FROM user_achievements WHERE user_id=$1 ON CONFLICT DO NOTHING', [guestId, playerId]);
  // Ledger keys are globally unique and already include the session/user context, so entries can move as-is.
  // Items (USR-016): the account keeps one of each; the guest's duplicate item ledger rows go.
  await tx.query(`DELETE FROM reward_ledger l WHERE l.user_id=$1 AND l.kind='item' AND EXISTS (SELECT 1 FROM user_items p WHERE p.user_id=$2 AND l.idempotency_key = 'item:' || $1 || ':' || p.item_id)`, [guestId, playerId]);
  await tx.query('INSERT INTO user_items(user_id,item_id,source_ref,granted_at) SELECT $2, item_id, source_ref, granted_at FROM user_items WHERE user_id=$1 ON CONFLICT DO NOTHING', [guestId, playerId]);
  await tx.query('DELETE FROM user_items WHERE user_id=$1', [guestId]);
  await tx.query('INSERT INTO season_claims(user_id,season_id,kind,ref,claimed_at) SELECT $2, season_id, kind, ref, claimed_at FROM season_claims WHERE user_id=$1 ON CONFLICT DO NOTHING', [guestId, playerId]);
  await tx.query('DELETE FROM season_claims WHERE user_id=$1', [guestId]);
  // A seasonal challenge claimed on both profiles pays out once.
  await tx.query(`DELETE FROM reward_ledger l WHERE l.user_id=$1 AND l.reason='season-challenge' AND EXISTS (
      SELECT 1 FROM reward_ledger p WHERE p.user_id=$2 AND p.reason='season-challenge' AND split_part(p.idempotency_key, ':', 2) = split_part(l.idempotency_key, ':', 2) AND split_part(p.idempotency_key, ':', 5) = split_part(l.idempotency_key, ':', 5))`, [guestId, playerId]);
  const xp = await tx.query<{ moved: number }>("WITH m AS (UPDATE reward_ledger SET user_id=$2 WHERE user_id=$1 RETURNING amount, kind) SELECT COALESCE(SUM(amount) FILTER (WHERE kind='xp'),0)::int AS moved FROM m", [guestId, playerId]);
  // Season points are recomputed from the ledger (GAM-011), so nothing is counted twice.
  await tx.query('DELETE FROM season_points WHERE user_id = ANY($1)', [[guestId, playerId]]);
  await tx.query(`INSERT INTO season_points(user_id,season_id,points) SELECT $1, split_part(idempotency_key, ':', 2), SUM(amount)::int FROM reward_ledger
      WHERE user_id=$1 AND kind='season' AND split_part(idempotency_key, ':', 2) IN (SELECT id FROM seasons) GROUP BY 2`, [playerId]);
  await tx.query("UPDATE users SET xp=(SELECT COALESCE(SUM(amount),0) FROM reward_ledger WHERE user_id=$1 AND kind='xp') WHERE id=$1", [playerId]);
  await tx.query('DELETE FROM favourites WHERE user_id=$1', [guestId]);
  await tx.query('DELETE FROM recent_plays WHERE user_id=$1', [guestId]);
  await tx.query('DELETE FROM saves WHERE user_id=$1', [guestId]);
  await tx.query('DELETE FROM save_active_slot WHERE user_id=$1', [guestId]);
  await tx.query('DELETE FROM experiment_assignments WHERE user_id=$1', [guestId]);
  // Analytics events follow the player only if the account has analytics consent; otherwise they are erased.
  await tx.query(`DELETE FROM analytics_events WHERE user_id=$1 AND NOT COALESCE((SELECT analytics FROM consent_records WHERE user_id=$2 ORDER BY id DESC LIMIT 1), false)`, [guestId, playerId]);
  await tx.query('UPDATE analytics_events SET user_id=$2 WHERE user_id=$1', [guestId, playerId]);
  await tx.query('UPDATE support_tickets SET user_id=$2 WHERE user_id=$1', [guestId, playerId]);
  await tx.query('DELETE FROM user_achievements WHERE user_id=$1', [guestId]);
  await tx.query('UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [guestId]);
  await tx.query('UPDATE users SET deleted_at=now(), xp=0 WHERE id=$1', [guestId]);
  return { favourites: fav.rowCount ?? 0, sessions: sessions.rowCount ?? 0, achievements: ach.rowCount ?? 0, xp: xp.rows[0]?.moved ?? 0 };
}
