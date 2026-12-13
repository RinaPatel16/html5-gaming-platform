/**
 * First-party analytics (ANA-001): a fixed event taxonomy, consent-gated storage, de-duplication by client
 * event id, and a retention limit. Props are validated per event so no free text or personal data gets in.
 */
import { createHash } from 'node:crypto';
import type pg from 'pg';
import { z } from 'zod';
import { captureError } from '../logger';

type Db = pg.Pool | pg.PoolClient;
const slug = z.string().regex(/^[a-z0-9-]{2,60}$/);

/** The event taxonomy. Adding an event means adding it here (and to docs/ANALYTICS.md). */
export const EVENT_TAXONOMY = {
  page_view: z.object({ section: z.enum(['home', 'games', 'game', 'category', 'collection', 'daily', 'quests', 'leaderboards', 'profile', 'search', 'other']) }),
  game_open: z.object({ game: slug }),
  game_start: z.object({ game: slug, mode: z.enum(['ranked', 'daily', 'practice', 'challenge', 'weekly', 'monthly']) }),
  game_finish: z.object({ game: slug, mode: z.enum(['ranked', 'daily', 'practice', 'challenge', 'weekly', 'monthly']), counted: z.boolean() }),
  search: z.object({ results: z.number().int().min(0).max(1000), length: z.number().int().min(0).max(80) }),
  challenge_share: z.object({ game: slug }),
  quest_claim: z.object({ quest: z.string().regex(/^[a-z0-9-]{2,40}$/) }),
  favourite: z.object({ game: slug, on: z.boolean() }),
  experiment_exposure: z.object({ experiment: z.string().regex(/^[a-z0-9-]{2,40}$/), variant: z.string().regex(/^[a-z0-9-]{1,20}$/) }),
} as const;
export type EventName = keyof typeof EVENT_TAXONOMY;

export const eventBatchSchema = z.object({
  events: z.array(z.object({
    id: z.string().uuid(),
    name: z.enum(Object.keys(EVENT_TAXONOMY) as [EventName, ...EventName[]]),
    props: z.record(z.string(), z.unknown()).default({}),
    path: z.string().max(200).regex(/^\/[A-Za-z0-9/_\-.]*$/).optional(), // path only: no query strings (they can hold search text or tokens)
    at: z.string().datetime(),
  })).min(1).max(50),
});

export const RETENTION_DAYS = Number(process.env.ANALYTICS_RETENTION_DAYS ?? 395); // 13 months

export async function hasAnalyticsConsent(db: Db, userId: string): Promise<boolean> {
  const r = await db.query<{ analytics: boolean }>('SELECT analytics FROM consent_records WHERE user_id=$1 ORDER BY id DESC LIMIT 1', [userId]);
  return r.rows[0]?.analytics === true;
}

/** Store a batch. Without consent nothing is stored. Invalid events are dropped individually. Returns counts. */
export async function ingest(db: Db, userId: string, batch: z.infer<typeof eventBatchSchema>) {
  if (!(await hasAnalyticsConsent(db, userId))) return { stored: 0, duplicate: 0, dropped: batch.events.length, consent: false };
  let stored = 0, duplicate = 0, dropped = 0;
  const now = Date.now();
  for (const e of batch.events) {
    const props = EVENT_TAXONOMY[e.name].safeParse(e.props);
    const at = Date.parse(e.at);
    // Events from the future or older than a day are clock errors or replays; drop them.
    if (!props.success || at > now + 5 * 60_000 || at < now - 24 * 3600_000) { dropped++; continue; }
    const r = await db.query('INSERT INTO analytics_events(event_id,user_id,name,props,path,occurred_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (event_id) DO NOTHING',
      [e.id, userId, e.name, props.data, e.path ?? null, new Date(at)]);
    if (r.rowCount) stored++; else duplicate++;
  }
  return { stored, duplicate, dropped, consent: true };
}

export async function purgeExpired(db: Db, days = RETENTION_DAYS): Promise<number> {
  const r = await db.query("DELETE FROM analytics_events WHERE occurred_at < now() - make_interval(days => $1)", [days]);
  return r.rowCount ?? 0;
}

export function startRetentionJob(db: pg.Pool, everyMs = 24 * 3600_000) {
  const t = setInterval(() => { purgeExpired(db).catch((e) => captureError(e, { job: 'analytics-retention' })); }, everyMs);
  t.unref();
  return t;
}

/** Anonymous load outcome counter (no identifiers). */
export async function recordLoad(db: Db, gameSlug: string, ok: boolean, ms: number) {
  await db.query(`INSERT INTO load_stats(day, game_id, ok, failed, total_ms) SELECT (now() AT TIME ZONE 'utc')::date, id, $2, $3, $4 FROM games WHERE slug=$1
    ON CONFLICT (day, game_id) DO UPDATE SET ok=load_stats.ok+EXCLUDED.ok, failed=load_stats.failed+EXCLUDED.failed, total_ms=load_stats.total_ms+EXCLUDED.total_ms`,
    [gameSlug, ok ? 1 : 0, ok ? 0 : 1, ok ? Math.min(Math.round(ms), 120_000) : 0]);
}

// ---------- Experiments (ANA-003) ----------
export const experimentSchema = z.object({
  key: z.string().regex(/^[a-z0-9-]{2,40}$/),
  description: z.string().trim().min(3).max(300),
  variants: z.array(z.object({ key: z.string().regex(/^[a-z0-9-]{1,20}$/), weight: z.number().int().min(1).max(100) })).min(2).max(5)
    .refine((v) => v[0]!.key === 'control', 'The first variant must be "control"')
    .refine((v) => new Set(v.map((x) => x.key)).size === v.length, 'Variant keys must be unique'),
  guardrail: z.object({ metric: z.enum(['finish_rate']), maxDrop: z.number().min(0.01).max(0.5), minSample: z.number().int().min(10).max(100_000) }),
});
export type Experiment = z.infer<typeof experimentSchema>;

/** Deterministic bucket: the same player always gets the same variant of an experiment. */
export function bucket(experimentKey: string, userId: string, variants: { key: string; weight: number }[]): string {
  const h = createHash('sha256').update(`${experimentKey}:${userId}`).digest().readUInt32BE(0) / 2 ** 32;
  const total = variants.reduce((a, v) => a + v.weight, 0);
  let acc = 0;
  for (const v of variants) { acc += v.weight / total; if (h < acc) return v.key; }
  return variants[variants.length - 1]!.key;
}

/**
 * Per-variant results. Guardrail: the share of started runs that players finish must not fall more than maxDrop
 * (relative) below control once each arm has minSample started runs. A breach stops the experiment.
 */
export async function experimentResults(db: Db, key: string) {
  const e = (await db.query('SELECT * FROM experiments WHERE key=$1', [key])).rows[0];
  if (!e) return null;
  const rows = (await db.query<{ variant: string; players: number; started: number; finished: number }>(
    `SELECT a.variant, count(DISTINCT a.user_id)::int AS players, count(s.id)::int AS started, count(s.id) FILTER (WHERE s.status='finished')::int AS finished
     FROM experiment_assignments a LEFT JOIN game_sessions s ON s.user_id=a.user_id AND s.started_at >= a.assigned_at
     WHERE a.experiment_key=$1 GROUP BY a.variant`, [key])).rows;
  const arms = (e.variants as { key: string }[]).map((v) => {
    const r = rows.find((x) => x.variant === v.key) ?? { players: 0, started: 0, finished: 0 };
    return { variant: v.key, players: r.players, started: r.started, finished: r.finished, finishRate: r.started ? r.finished / r.started : null };
  });
  const control = arms[0]!;
  const g = e.guardrail as Experiment['guardrail'];
  const breaches = arms.slice(1).filter((a) => control.finishRate !== null && a.finishRate !== null && control.started >= g.minSample && a.started >= g.minSample
    && a.finishRate < control.finishRate * (1 - g.maxDrop)).map((a) => a.variant);
  return { key, status: e.status as string, stopReason: e.stop_reason as string | null, guardrail: g, arms, breaches, enoughData: arms.every((a) => a.started >= g.minSample) };
}
