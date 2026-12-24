import type pg from 'pg';
import { GAME_COLUMNS, toCard } from '../routes/games';

export type Device = 'desktop' | 'mobile' | 'tablet';

/**
 * Rule-based recommendations (REC-001). Transparent and explainable: every card says why it is shown.
 *  - "Because you played X": unplayed games sharing categories/tags with games you played (since your last reset).
 *  - Device-suitable: when a device is known, only games that support it.
 *  - Fallback (no history, or personalisation off): featured originals, labelled as non-personal.
 */
export async function recommendationsFor(db: pg.Pool, userId: string | undefined, device: Device | undefined, limit = 12, scope = 'TRUE') {
  const deviceFilter = `${device ? `AND $2::text = ANY(g.devices)` : 'AND $2::text IS NULL'} AND ${scope}`;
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
        // REC-003: once the co-play model is validated, "players who play X also play Y" comes first.
        if ((await db.query("SELECT status FROM rec_model_runs ORDER BY id DESC LIMIT 1")).rows[0]?.status === 'active') {
          const co = await db.query(
            `SELECT ${GAME_COLUMNS}, src.title AS because, best.score FROM games g
             CROSS JOIN LATERAL (SELECT rs.game_id, rs.score FROM rec_similar rs WHERE rs.similar_id=g.id AND rs.game_id = ANY($1::uuid[]) ORDER BY rs.score DESC LIMIT 1) best
             JOIN games src ON src.id=best.game_id
             WHERE g.status='published' AND NOT (g.id = ANY($1::uuid[])) ${deviceFilter} ORDER BY best.score DESC, g.title LIMIT $3`, [played, device ?? null, limit]);
          const items = co.rows.map((r) => ({ ...toCard(r), reason: `Players who play ${r.because} also play this` }));
          if (items.length) return { personal, model: 'co-play', items };
        }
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

/**
 * REC-003: item-to-item co-play model. Built only from players who left personalisation on, from finished runs in the
 * last 180 days. It is used only when there is enough data (MIN_PLAYERS players with two or more games) and when, on a
 * leave-one-out check, it finds each player's most recent game in its top 3 more often than "most played" does.
 */
export const MIN_PLAYERS = 50;
export async function trainCoPlay(db: pg.Pool, minPlayers = MIN_PLAYERS) {
  // Each player's games in the order they last played them; the most recent one is held out in the check below.
  const rows = (await db.query<{ user_id: string; games: string[] }>(`SELECT user_id, array_agg(game_id ORDER BY last_at) AS games FROM (
      SELECT s.user_id, s.game_id, max(s.finished_at) AS last_at FROM game_sessions s JOIN users u ON u.id=s.user_id
      WHERE u.personalised AND u.deleted_at IS NULL AND s.status='finished' AND s.finished_at > now() - interval '180 days'
        AND s.finished_at > COALESCE(u.personalisation_reset_at, '-infinity') GROUP BY s.user_id, s.game_id) x
    GROUP BY user_id HAVING count(*) >= 2`)).rows;
  const record = async (status: string, pairs: number, hit: number | null, base: number | null) =>
    (await db.query('INSERT INTO rec_model_runs(players,pairs,status,hit_rate,baseline_hit_rate) VALUES ($1,$2,$3,$4,$5) RETURNING *', [rows.length, pairs, status, hit, base])).rows[0];
  if (rows.length < minPlayers) { await db.query('DELETE FROM rec_similar'); return record('insufficient', 0, null, null); }
  const build = (users: string[][]) => {
    const count = new Map<string, number>(); const pair = new Map<string, number>();
    for (const gs of users) for (const a of gs) { count.set(a, (count.get(a) ?? 0) + 1); for (const b of gs) if (a !== b) pair.set(`${a}|${b}`, (pair.get(`${a}|${b}`) ?? 0) + 1); }
    const sim = new Map<string, { id: string; score: number; together: number }[]>();
    for (const [k, n] of pair) { if (n < 3) continue; const [a, b] = k.split('|') as [string, string]; const list = sim.get(a) ?? []; list.push({ id: b, score: n / Math.sqrt(count.get(a)! * count.get(b)!), together: n }); sim.set(a, list); }
    for (const l of sim.values()) l.sort((x, y) => y.score - x.score);
    return { sim, count };
  };
  // Leave-one-out: hide each player's last game, rank by the model built without that player.
  let hit = 0, base = 0, n = 0;
  const all = rows.map((r) => r.games);
  for (let i = 0; i < all.length; i++) {
    const gs = all[i]!; const held = gs[gs.length - 1]!; const known = gs.slice(0, -1);
    const { sim, count } = build(all.filter((_, j) => j !== i));
    const scores = new Map<string, number>();
    for (const k of known) for (const s of sim.get(k) ?? []) if (!known.includes(s.id)) scores.set(s.id, Math.max(scores.get(s.id) ?? 0, s.score));
    const top = [...scores.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map((x) => x[0]);
    const pop = [...count.entries()].filter(([id]) => !known.includes(id)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 3).map((x) => x[0]);
    n++; if (top.includes(held)) hit++; if (pop.includes(held)) base++;
  }
  const { sim } = build(all);
  await db.query('DELETE FROM rec_similar');
  let pairs = 0;
  for (const [a, list] of sim) for (const s of list.slice(0, 20)) { await db.query('INSERT INTO rec_similar(game_id,similar_id,score,together) VALUES ($1,$2,$3,$4)', [a, s.id, s.score, s.together]); pairs++; }
  const hitRate = hit / n, baseRate = base / n;
  return record(hitRate > baseRate ? 'active' : 'not_better', pairs, hitRate, baseRate);
}
