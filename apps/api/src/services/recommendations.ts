import type pg from 'pg';
import { GAME_COLUMNS, toCard } from '../routes/games';

export type Device = 'desktop' | 'mobile' | 'tablet';

/**
 * Rule-based recommendations (REC-001). Transparent and explainable: every card says why it is shown.
 *  - "Because you played X": unplayed games sharing categories/tags with games you played (since your last reset).
 *  - Device-suitable: when a device is known, only games that support it.
 *  - Fallback (no history, or personalisation off): featured originals, labelled as non-personal.
 */
export async function recommendationsFor(db: pg.Pool, userId: string | undefined, device: Device | undefined, limit = 12) {
  const deviceFilter = device ? `AND $2::text = ANY(g.devices)` : 'AND $2::text IS NULL';
  let personal = false;
  if (userId) {
    const u = await db.query<{ personalised: boolean; personalisation_reset_at: Date | null }>('SELECT personalised, personalisation_reset_at FROM users WHERE id=$1', [userId]);
    const row = u.rows[0];
    if (row?.personalised) {
      const history = await db.query<{ game_id: string; title: string; slug: string }>(
        `SELECT rp.game_id, g.title, g.slug FROM recent_plays rp JOIN games g ON g.id=rp.game_id
         WHERE rp.user_id=$1 AND rp.last_played_at > COALESCE($2::timestamptz, '-infinity') ORDER BY rp.last_played_at DESC LIMIT 10`, [userId, row.personalisation_reset_at]);
      if (history.rows.length) {
        personal = true;
        const played = history.rows.map((h) => h.game_id);
        const out = await db.query(
          `WITH src AS (SELECT g.id, g.title, g.tags, ARRAY(SELECT category_slug FROM game_categories WHERE game_id=g.id) AS cats, ord FROM unnest($1::uuid[]) WITH ORDINALITY AS h(id, ord) JOIN games g ON g.id=h.id)
           SELECT ${GAME_COLUMNS}, best.title AS because, best.score FROM games g
           CROSS JOIN LATERAL (
             SELECT src.title, (cardinality(ARRAY(SELECT unnest(src.tags) INTERSECT SELECT unnest(g.tags))) * 2
               + (SELECT count(*) FROM game_categories gc WHERE gc.game_id=g.id AND gc.category_slug = ANY(src.cats)))::int AS score
             FROM src ORDER BY score DESC, src.ord LIMIT 1) best
           WHERE g.status='published' AND NOT (g.id = ANY($1::uuid[])) ${deviceFilter} AND best.score > 0
           ORDER BY best.score DESC, g.title LIMIT $3`, [played, device ?? null, limit]);
        const items = out.rows.map((r) => ({ ...toCard(r), reason: `Because you played ${r.because}` }));
        if (items.length) return { personal, items };
      }
    }
  }
  const out = await db.query(`SELECT ${GAME_COLUMNS} FROM games g WHERE g.status='published' ${deviceFilter} ORDER BY g.featured DESC, g.title LIMIT $1`, [limit, device ?? null]);
  return { personal: false, items: out.rows.map((r) => ({ ...toCard(r), reason: device ? `Works well on ${device}` : 'Popular pick from our team' })) };
}
