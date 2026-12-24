import type pg from 'pg';
import { levelForXp } from './rewards';
import { notify, progressOf, type QuestGoal } from './engagement';

type Db = pg.Pool | pg.PoolClient;

/* ---------- Cosmetics (USR-016) ---------- */

export interface Item { id: string; kind: 'frame' | 'title' | 'badge'; name: string; description: string; source: string; unlockLevel: number | null; style: string }
const toItem = (r: Record<string, unknown>): Item => ({ id: r.id as string, kind: r.kind as Item['kind'], name: r.name as string, description: r.description as string, source: r.source as string, unlockLevel: (r.unlock_level as number | null) ?? null, style: r.style as string });

/** Grant an item once, through the idempotent ledger. Returns true if newly granted. */
export async function grantItem(tx: pg.PoolClient, userId: string, itemId: string, sourceRef: string): Promise<boolean> {
  const ins = await tx.query('INSERT INTO user_items(user_id,item_id,source_ref) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [userId, itemId, sourceRef]);
  if (!ins.rowCount) return false;
  await tx.query("INSERT INTO reward_ledger(user_id,kind,amount,reason,idempotency_key) VALUES ($1,'item',1,$2,$3) ON CONFLICT (idempotency_key) DO NOTHING", [userId, sourceRef.slice(0, 60), `item:${userId}:${itemId}`]);
  return true;
}

/** Starter and level items are granted when the inventory is read, so they also reach players who levelled up before items existed. */
export async function syncEarnedItems(tx: pg.PoolClient, userId: string): Promise<void> {
  const u = await tx.query<{ xp: number; kind: string }>('SELECT xp, kind FROM users WHERE id=$1', [userId]);
  if (!u.rows[0]) return;
  const { level } = levelForXp(u.rows[0].xp);
  const due = await tx.query<{ id: string; source: string }>(
    `SELECT id, source FROM cosmetic_items c WHERE (source='starter' OR (source='level' AND unlock_level <= $2))
       AND NOT EXISTS (SELECT 1 FROM user_items ui WHERE ui.user_id=$1 AND ui.item_id=c.id)`, [userId, level]);
  for (const r of due.rows) await grantItem(tx, userId, r.id, r.source === 'starter' ? 'starter' : `level:${level}`);
}

export async function inventory(db: Db, userId: string) {
  // Premium items are usable while the premium-cosmetics benefit lasts; when it ends they are taken off.
  const premium = (await db.query("SELECT 1 FROM entitlements WHERE user_id=$1 AND benefit='premium-cosmetics' AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now())", [userId])).rowCount! > 0;
  if (!premium) {
    await db.query("UPDATE users SET equipped_frame=CASE WHEN equipped_frame IN (SELECT id FROM cosmetic_items WHERE source='premium') THEN NULL ELSE equipped_frame END, equipped_title=CASE WHEN equipped_title IN (SELECT id FROM cosmetic_items WHERE source='premium') THEN NULL ELSE equipped_title END WHERE id=$1", [userId]);
  }
  const all = await db.query(`SELECT c.*, ui.granted_at, ui.source_ref FROM cosmetic_items c LEFT JOIN user_items ui ON ui.item_id=c.id AND ui.user_id=$1 ORDER BY c.kind, c.source, c.unlock_level NULLS FIRST, c.id`, [userId]);
  const eq = await db.query<{ equipped_frame: string | null; equipped_title: string | null }>('SELECT equipped_frame, equipped_title FROM users WHERE id=$1', [userId]);
  return {
    items: all.rows.map((r) => ({ ...toItem(r), owned: !!r.granted_at || (r.source === 'premium' && premium), grantedAt: r.granted_at ?? null })),
    equipped: { frame: eq.rows[0]?.equipped_frame ?? null, title: eq.rows[0]?.equipped_title ?? null },
  };
}

/* ---------- Seasons (GAM-011, TRN-009, DIS-023) ---------- */

export interface SeasonRow { id: string; title: string; theme: string; starts_at: Date; ends_at: Date; tiers: { tier: number; points: number; item: string }[]; challenges: { id: string; title: string; goal: QuestGoal; points: number }[] }
/** How long after a season ends players can still claim tiers they earned. */
export const SEASON_CLAIM_GRACE_DAYS = 14;
/** Season points per finished run, and the daily cap on runs that earn them. */
export const SEASON_RULES = { perRun: 10, practiceRun: 5, dailyBonus: 15, runsPerDay: 30 };

export async function currentSeason(db: Db, now = new Date()): Promise<SeasonRow | null> {
  const r = await db.query<SeasonRow>('SELECT * FROM seasons WHERE starts_at <= $1 AND ends_at > $1 ORDER BY starts_at DESC LIMIT 1', [now]);
  return r.rows[0] ?? null;
}

async function addSeasonPoints(tx: pg.PoolClient, userId: string, seasonId: string, amount: number, reason: string, key: string): Promise<number> {
  if (amount <= 0) return 0;
  const ins = await tx.query("INSERT INTO reward_ledger(user_id,kind,amount,reason,idempotency_key) VALUES ($1,'season',$2,$3,$4) ON CONFLICT (idempotency_key) DO NOTHING", [userId, amount, reason, key]);
  if (!ins.rowCount) return 0;
  await tx.query('INSERT INTO season_points(user_id,season_id,points) VALUES ($1,$2,$3) ON CONFLICT (user_id,season_id) DO UPDATE SET points = season_points.points + $3', [userId, seasonId, amount]);
  return amount;
}

/** Season points for a finished run (called from the finish handler, inside its transaction). */
export async function awardSeasonRun(tx: pg.PoolClient, userId: string, sessionId: string, mode: string, now = new Date()): Promise<number> {
  const s = await currentSeason(tx, now);
  if (!s) return 0;
  const today = await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM reward_ledger WHERE user_id=$1 AND kind='season' AND reason='season-run' AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'", [userId]);
  if ((today.rows[0]?.n ?? 0) >= SEASON_RULES.runsPerDay) return 0;
  let pts = await addSeasonPoints(tx, userId, s.id, mode === 'practice' ? SEASON_RULES.practiceRun : SEASON_RULES.perRun, 'season-run', `season:${s.id}:run:${sessionId}`);
  if (mode === 'daily') pts += await addSeasonPoints(tx, userId, s.id, SEASON_RULES.dailyBonus, 'season-daily', `season:${s.id}:daily:${sessionId}`);
  return pts;
}

export async function seasonView(db: Db, season: SeasonRow, userId?: string) {
  const pts = userId ? (await db.query<{ points: number }>('SELECT points FROM season_points WHERE user_id=$1 AND season_id=$2', [userId, season.id])).rows[0]?.points ?? 0 : 0;
  const claims = userId ? (await db.query<{ kind: string; ref: string }>('SELECT kind, ref FROM season_claims WHERE user_id=$1 AND season_id=$2', [userId, season.id])).rows : [];
  const claimed = new Set(claims.map((c) => `${c.kind}:${c.ref}`));
  const items = new Map((await db.query('SELECT * FROM cosmetic_items WHERE id = ANY($1)', [season.tiers.map((t) => t.item)])).rows.map((r) => [r.id as string, toItem(r)]));
  const challenges = [];
  for (const c of season.challenges) {
    const progress = userId ? await progressOf(db, userId, c.goal, season.starts_at, season.ends_at) : 0;
    challenges.push({ id: c.id, title: c.title, points: c.points, progress: Math.min(progress, c.goal.n), target: c.goal.n, complete: progress >= c.goal.n, claimed: claimed.has(`challenge:${c.id}`) });
  }
  return {
    id: season.id, title: season.title, theme: season.theme, startsAt: season.starts_at, endsAt: season.ends_at,
    claimUntil: new Date(season.ends_at.getTime() + SEASON_CLAIM_GRACE_DAYS * 86400_000),
    myPoints: pts,
    tiers: season.tiers.map((t) => ({ tier: t.tier, points: t.points, item: items.get(t.item) ?? null, reached: pts >= t.points, claimed: claimed.has(`tier:${t.tier}`) })),
    challenges,
    rules: `Every finished run earns ${SEASON_RULES.perRun} season points (${SEASON_RULES.practiceRun} in practice), a daily challenge earns ${SEASON_RULES.dailyBonus} more, up to ${SEASON_RULES.runsPerDay} runs a day. Seasonal challenges add more. Every reward on the track is free.`,
  };
}

export async function claimSeason(tx: pg.PoolClient, userId: string, seasonId: string, what: { tier: number } | { challenge: string }, now = new Date()): Promise<{ error: string } | { granted: string | number }> {
  const s = (await tx.query<SeasonRow>('SELECT * FROM seasons WHERE id=$1', [seasonId])).rows[0];
  if (!s || s.starts_at > now) return { error: 'unknown' };
  if ('tier' in what) {
    if (now.getTime() > s.ends_at.getTime() + SEASON_CLAIM_GRACE_DAYS * 86400_000) return { error: 'closed' };
    const t = s.tiers.find((x) => x.tier === what.tier);
    if (!t) return { error: 'unknown' };
    const pts = (await tx.query<{ points: number }>('SELECT points FROM season_points WHERE user_id=$1 AND season_id=$2', [userId, seasonId])).rows[0]?.points ?? 0;
    if (pts < t.points) return { error: 'incomplete' };
    const ins = await tx.query("INSERT INTO season_claims(user_id,season_id,kind,ref) VALUES ($1,$2,'tier',$3) ON CONFLICT DO NOTHING", [userId, seasonId, String(t.tier)]);
    if (ins.rowCount) await grantItem(tx, userId, t.item, `season:${seasonId}:tier:${t.tier}`);
    return { granted: t.item };
  }
  if (now >= s.ends_at) return { error: 'closed' };
  const c = s.challenges.find((x) => x.id === what.challenge);
  if (!c) return { error: 'unknown' };
  if ((await progressOf(tx, userId, c.goal, s.starts_at, s.ends_at)) < c.goal.n) return { error: 'incomplete' };
  const ins = await tx.query("INSERT INTO season_claims(user_id,season_id,kind,ref) VALUES ($1,$2,'challenge',$3) ON CONFLICT DO NOTHING", [userId, seasonId, c.id]);
  if (!ins.rowCount) return { granted: 0 };
  return { granted: await addSeasonPoints(tx, userId, seasonId, c.points, 'season-challenge', `season:${seasonId}:challenge:${userId}:${c.id}`) };
}

/* ---------- Community goals (TRN-006) ---------- */

export interface GoalConfig { metric: 'finishes' | 'score'; target: number }
const COUNTED = `s.status='finished' AND NOT s.assisted AND s.mode <> 'practice' AND s.integrity IN ('verified','plausible','reviewed')`;

export async function communityProgress(db: Db, ev: { game_id: string | null; starts_at: Date; ends_at: Date; config: GoalConfig }, userId?: string) {
  const agg = ev.config.metric === 'score' ? 'COALESCE(sum(s.score),0)::bigint' : 'count(*)::bigint';
  const where = `${COUNTED} AND s.finished_at >= $1 AND s.finished_at < $2 AND ($3::uuid IS NULL OR s.game_id=$3)`;
  const all = await db.query<{ v: string; people: number }>(`SELECT ${agg} AS v, count(DISTINCT s.user_id)::int AS people FROM game_sessions s WHERE ${where}`, [ev.starts_at, ev.ends_at, ev.game_id]);
  const mine = userId ? await db.query<{ v: string }>(`SELECT ${agg} AS v FROM game_sessions s WHERE ${where} AND s.user_id=$4`, [ev.starts_at, ev.ends_at, ev.game_id, userId]) : null;
  const progress = Number(all.rows[0]?.v ?? 0);
  return { metric: ev.config.metric, target: ev.config.target, progress, percent: Math.min(100, Math.floor((progress / ev.config.target) * 100)), contributors: all.rows[0]?.people ?? 0, complete: progress >= ev.config.target, myContribution: mine ? Number(mine.rows[0]?.v ?? 0) : 0 };
}

/* ---------- Tournaments (TRN-004) ---------- */

export interface TournamentRow { id: string; slug: string; title: string; game_id: string; variant: string; capacity: number; registration_opens: Date; starts_at: Date; round_hours: number; status: string; reward_item: string | null; rounds: number | null; champion: string | null; verification: string; game_title: string }

/** Standard bracket order so the top seeds meet last: for 8 → [1,8,4,5,2,7,3,6]. */
export function bracketOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const n = order.length * 2;
    order = order.flatMap((s) => [s, n + 1 - s]);
  }
  return order;
}

const roundWindow = (t: TournamentRow, round: number) => ({ from: new Date(t.starts_at.getTime() + (round - 1) * t.round_hours * 3600_000), to: new Date(t.starts_at.getTime() + round * t.round_hours * 3600_000) });

async function bestInWindow(tx: pg.PoolClient, t: TournamentRow, userId: string, from: Date, to: Date) {
  const integrity = t.verification === 'replay' ? ['verified', 'reviewed'] : ['verified', 'plausible', 'reviewed'];
  const r = await tx.query<{ score: number; finished_at: Date }>(
    `SELECT score, finished_at FROM game_sessions WHERE user_id=$1 AND game_id=$2 AND variant=$3 AND mode='ranked' AND status='finished' AND NOT assisted
       AND integrity = ANY($4) AND finished_at >= $5 AND finished_at < $6 ORDER BY score DESC, finished_at ASC LIMIT 1`, [userId, t.game_id, t.variant, integrity, from, to]);
  return r.rows[0] ?? null;
}

/**
 * Move a tournament forward to "now": seed the bracket when it starts, decide every round whose window has closed
 * and build the next one. Safe to call from any request; the row lock makes concurrent calls wait.
 */
export async function advanceTournament(tx: pg.PoolClient, tournamentId: string, now = new Date()): Promise<void> {
  const t = (await tx.query<TournamentRow>(`SELECT t.*, g.verification, g.title AS game_title FROM tournaments t JOIN games g ON g.id=t.game_id WHERE t.id=$1 FOR UPDATE OF t`, [tournamentId])).rows[0];
  if (!t || t.status === 'finished' || t.status === 'cancelled') return;
  if (t.status === 'scheduled') {
    if (now < t.starts_at) return;
    // Seed by each entrant's best confirmed all-time score on this game, then by who registered first.
    const integrity = t.verification === 'replay' ? ['verified', 'reviewed'] : ['verified', 'plausible', 'reviewed'];
    const entries = (await tx.query<{ user_id: string }>(
      `SELECT e.user_id FROM tournament_entries e JOIN users u ON u.id=e.user_id AND u.deleted_at IS NULL WHERE e.tournament_id=$1
       ORDER BY (SELECT max(score) FROM game_sessions s WHERE s.user_id=e.user_id AND s.game_id=$2 AND s.variant=$3 AND s.mode='ranked' AND s.status='finished' AND NOT s.assisted AND s.integrity = ANY($4)) DESC NULLS LAST, e.registered_at ASC`,
      [t.id, t.game_id, t.variant, integrity])).rows;
    if (entries.length < 2) {
      await tx.query("UPDATE tournaments SET status='cancelled' WHERE id=$1", [t.id]);
      for (const e of entries) await notify(tx, e.user_id, { kind: 'tournament', title: `${t.title} was cancelled`, body: 'Not enough players registered.', link: `/tournaments/${t.slug}`, dedupeKey: `trn:${t.id}:cancel:${e.user_id}` });
      return;
    }
    let size = 2;
    while (size < entries.length) size *= 2;
    const rounds = Math.log2(size);
    for (const [i, e] of entries.entries()) await tx.query('UPDATE tournament_entries SET seed=$3 WHERE tournament_id=$1 AND user_id=$2', [t.id, e.user_id, i + 1]);
    const order = bracketOrder(size);
    for (let slot = 0; slot < size / 2; slot++) {
      const a = entries[order[slot * 2]! - 1]?.user_id ?? null;
      const b = entries[order[slot * 2 + 1]! - 1]?.user_id ?? null;
      const bye = !a || !b;
      await tx.query(`INSERT INTO tournament_matches(tournament_id,round,slot,a,b,winner,decided_by,decided_at) VALUES ($1,1,$2,$3,$4,$5,$6,$7)`,
        [t.id, slot, a ?? b, a ? b : null, bye ? (a ?? b) : null, bye ? 'bye' : null, bye ? now : null]);
    }
    await tx.query("UPDATE tournaments SET status='running', rounds=$2 WHERE id=$1", [t.id, rounds]);
    t.status = 'running'; t.rounds = rounds;
    for (const e of entries) await notify(tx, e.user_id, { kind: 'tournament', title: `${t.title} has started`, body: `Round 1 is on. Set your best ${t.game_title} score before the round closes.`, link: `/tournaments/${t.slug}`, dedupeKey: `trn:${t.id}:start:${e.user_id}` });
  }
  for (let round = 1; round <= (t.rounds ?? 0); round++) {
    const w = roundWindow(t, round);
    const matches = (await tx.query<{ id: string; slot: number; a: string; b: string | null; winner: string | null }>('SELECT id, slot, a, b, winner FROM tournament_matches WHERE tournament_id=$1 AND round=$2 ORDER BY slot', [t.id, round])).rows;
    if (!matches.length) return;
    if (matches.some((m) => !m.winner)) {
      if (now < w.to) return;
      const seeds = new Map((await tx.query<{ user_id: string; seed: number }>('SELECT user_id, seed FROM tournament_entries WHERE tournament_id=$1', [t.id])).rows.map((r) => [r.user_id, r.seed]));
      for (const m of matches.filter((x) => !x.winner)) {
        const sa = await bestInWindow(tx, t, m.a, w.from, w.to);
        const sb = m.b ? await bestInWindow(tx, t, m.b, w.from, w.to) : null;
        let winner: string; let by: 'scores' | 'walkover';
        if (sa && sb) { by = 'scores'; winner = sa.score > sb.score || (sa.score === sb.score && sa.finished_at <= sb.finished_at) ? m.a : m.b!; }
        else if (sa || sb) { by = 'walkover'; winner = sa ? m.a : m.b!; }
        else { by = 'walkover'; winner = (seeds.get(m.a) ?? 999) <= (seeds.get(m.b!) ?? 999) ? m.a : m.b!; } // nobody played: the higher seed goes through
        await tx.query('UPDATE tournament_matches SET a_score=$2, b_score=$3, winner=$4, decided_by=$5, decided_at=$6 WHERE id=$1', [m.id, sa?.score ?? null, sb?.score ?? null, winner, by, now]);
        m.winner = winner;
      }
    }
    if (round === t.rounds) {
      const champ = matches[0]!.winner!;
      await tx.query("UPDATE tournaments SET status='finished', champion=$2 WHERE id=$1", [t.id, champ]);
      if (t.reward_item) await grantItem(tx, champ, t.reward_item, `tournament:${t.slug}`);
      const all = (await tx.query<{ user_id: string }>('SELECT user_id FROM tournament_entries WHERE tournament_id=$1', [t.id])).rows;
      for (const e of all) await notify(tx, e.user_id, { kind: 'tournament', title: e.user_id === champ ? `You won ${t.title}!` : `${t.title} has finished`, body: e.user_id === champ ? 'Congratulations, champion.' : 'See the final bracket and standings.', link: `/tournaments/${t.slug}`, dedupeKey: `trn:${t.id}:final:${e.user_id}` });
      return;
    }
    const next = (await tx.query('SELECT 1 FROM tournament_matches WHERE tournament_id=$1 AND round=$2', [t.id, round + 1])).rowCount;
    if (!next) {
      for (let slot = 0; slot < matches.length / 2; slot++) {
        await tx.query('INSERT INTO tournament_matches(tournament_id,round,slot,a,b) VALUES ($1,$2,$3,$4,$5)', [t.id, round + 1, slot, matches[slot * 2]!.winner, matches[slot * 2 + 1]!.winner]);
      }
    }
  }
}

/** Placement for the standings: how far each entrant got. */
export function placementLabel(reachedRound: number, rounds: number, champion: boolean): string {
  if (champion) return 'Champion';
  const left = rounds - reachedRound;
  if (left === 0) return 'Runner-up';
  if (left === 1) return 'Semi-finalist';
  if (left === 2) return 'Quarter-finalist';
  return `Round ${reachedRound}`;
}

/* ---------- Regions for regional boards (SCR-007) ---------- */

const REGION_CODES: Record<string, string> = {
  africa: 'DZ AO BJ BW BF BI CV CM CF TD KM CD CG CI DJ EG GQ ER SZ ET GA GM GH GN GW KE LS LR LY MG MW ML MR MU YT MA MZ NA NE NG RE RW SH ST SN SC SL SO ZA SS SD TZ TG TN UG EH ZM ZW',
  americas: 'AI AG AR AW BS BB BZ BM BO BQ BR CA KY CL CO CR CU CW DM DO EC SV FK GF GL GD GP GT GY HT HN JM MQ MX MS NI PA PY PE PR BL KN LC MF PM VC SX SR TT TC US UY VE VG VI',
  asia: 'AF AM AZ BH BD BT BN KH CN CY GE HK IN ID IR IQ IL JP JO KZ KW KG LA LB MO MY MV MN MM NP KP OM PK PS PH QA SA SG KR LK SY TW TJ TH TL TR TM AE UZ VN YE',
  europe: 'AX AL AD AT BY BE BA BG HR CZ DK EE FO FI FR DE GI GR GG HU IS IE IM IT JE XK LV LI LT LU MT MD MC ME NL MK NO PL PT RO RU SM RS SK SI ES SJ SE CH UA GB VA',
  oceania: 'AS AU CK FJ PF GU KI MH FM NR NC NZ NU NF MP PW PG PN WS SB TK TO TV VU WF',
};
export const REGIONS = Object.keys(REGION_CODES);
export function regionOf(country: string | null | undefined): string | null {
  if (!country) return null;
  for (const [r, codes] of Object.entries(REGION_CODES)) if (codes.split(' ').includes(country)) return r;
  return null;
}
export function countriesIn(region: string): string[] { return REGION_CODES[region]?.split(' ') ?? []; }
