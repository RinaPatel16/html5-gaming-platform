import type pg from 'pg';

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
    `INSERT INTO saves(user_id,game_id,data,version,updated_at) SELECT $2, game_id, data, version, updated_at FROM saves WHERE user_id=$1
     ON CONFLICT (user_id,game_id) DO UPDATE SET data=EXCLUDED.data, version=saves.version+1, updated_at=EXCLUDED.updated_at
     WHERE EXCLUDED.updated_at > saves.updated_at`, [guestId, playerId]);
  // Daily attempts: if both played the same daily, keep the account's attempt and demote the guest's to practice.
  await tx.query(
    `UPDATE game_sessions g SET mode='practice', daily_date=NULL WHERE g.user_id=$1 AND g.mode='daily'
     AND EXISTS (SELECT 1 FROM game_sessions p WHERE p.user_id=$2 AND p.mode='daily' AND p.game_id=g.game_id AND p.daily_date=g.daily_date)`, [guestId, playerId]);
  const sessions = await tx.query('UPDATE game_sessions SET user_id=$2 WHERE user_id=$1', [guestId, playerId]);
  await tx.query('UPDATE challenges SET creator_id=$2 WHERE creator_id=$1', [guestId, playerId]);
  const ach = await tx.query('INSERT INTO user_achievements(user_id,achievement_id,session_id,unlocked_at) SELECT $2, achievement_id, session_id, unlocked_at FROM user_achievements WHERE user_id=$1 ON CONFLICT DO NOTHING', [guestId, playerId]);
  // Ledger keys are globally unique and already include the session/user context, so entries can move as-is.
  const xp = await tx.query<{ moved: number }>('WITH m AS (UPDATE reward_ledger SET user_id=$2 WHERE user_id=$1 RETURNING amount) SELECT COALESCE(SUM(amount),0)::int AS moved FROM m', [guestId, playerId]);
  await tx.query("UPDATE users SET xp=(SELECT COALESCE(SUM(amount),0) FROM reward_ledger WHERE user_id=$1 AND kind='xp') WHERE id=$1", [playerId]);
  await tx.query('DELETE FROM favourites WHERE user_id=$1', [guestId]);
  await tx.query('DELETE FROM recent_plays WHERE user_id=$1', [guestId]);
  await tx.query('DELETE FROM saves WHERE user_id=$1', [guestId]);
  await tx.query('DELETE FROM user_achievements WHERE user_id=$1', [guestId]);
  await tx.query('UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [guestId]);
  await tx.query('UPDATE users SET deleted_at=now(), xp=0 WHERE id=$1', [guestId]);
  return { favourites: fav.rowCount ?? 0, sessions: sessions.rowCount ?? 0, achievements: ach.rowCount ?? 0, xp: xp.rows[0]?.moved ?? 0 };
}
