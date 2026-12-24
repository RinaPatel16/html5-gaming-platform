import { recordBuildLoad } from './developers';
import { Router, type Request } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requireRole, requireUser } from '../auth';
import { withTx } from '../db';
import { ApiError, badRequest, notFound, parse, rateLimit } from '../http';
import { bucket, eventBatchSchema, experimentResults, experimentSchema, ingest, recordLoad, type Experiment } from '../services/analytics';

const reason = z.string().trim().min(3).max(300);

/** Analytics (ANA-001/002/003): consent-gated events, anonymous load counters, dashboards and experiments. */
export function analyticsRoutes(db: pg.Pool) {
  const r = Router();
  const staff = (req: Request) => requireRole(req, 'admin', 'editor');
  const admin = (req: Request) => requireRole(req, 'admin');
  const audit = (tx: pg.PoolClient, actor: string, action: string, target: string, details: object) =>
    tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)', [actor, action, target, details]);

  /** Product events. Stored only with analytics consent; otherwise accepted and discarded. */
  r.post('/events', rateLimit('events', 60, 60_000), async (req, res) => {
    const u = requireUser(req);
    res.status(202).json(await ingest(db, u.id, parse(eventBatchSchema, req.body)));
  });

  /** Anonymous game load outcome (operational health; no identifiers kept). */
  r.post('/telemetry/load', rateLimit('telemetry', 60, 60_000), async (req, res) => {
    const body = parse(z.object({ game: z.string().regex(/^[a-z0-9-]{2,60}$/), ok: z.boolean(), ms: z.number().min(0).max(600_000), build: z.string().uuid().optional() }), req.body);
    await recordLoad(db, body.game, body.ok, body.ms);
    if (body.build) await recordBuildLoad(db, body.build, body.ok);
    res.status(204).end();
  });

  /** Dashboard (ANA-002): active players, load success, start conversion and retention, from real data only. */
  r.get('/admin/analytics', async (req, res) => {
    staff(req);
    const q = parse(z.object({ days: z.coerce.number().int().min(7).max(90).default(28) }), req.query);
    const active = (await db.query(`SELECT
        count(DISTINCT user_id) FILTER (WHERE started_at > now() - interval '1 day')::int AS dau,
        count(DISTINCT user_id) FILTER (WHERE started_at > now() - interval '7 days')::int AS wau,
        count(DISTINCT user_id) FILTER (WHERE started_at > now() - interval '30 days')::int AS mau
      FROM game_sessions`)).rows[0];
    const daily = (await db.query(`WITH days AS (SELECT generate_series((now() AT TIME ZONE 'utc')::date - ($1::int - 1), (now() AT TIME ZONE 'utc')::date, interval '1 day')::date AS day)
      SELECT d.day,
        (SELECT count(DISTINCT user_id) FROM game_sessions s WHERE (s.started_at AT TIME ZONE 'utc')::date = d.day)::int AS players,
        (SELECT count(*) FROM game_sessions s WHERE (s.started_at AT TIME ZONE 'utc')::date = d.day)::int AS started,
        (SELECT count(*) FROM game_sessions s WHERE (s.started_at AT TIME ZONE 'utc')::date = d.day AND s.status IN ('finished','removed'))::int AS finished,
        COALESCE((SELECT sum(ok) FROM load_stats l WHERE l.day = d.day), 0)::int AS loads_ok,
        COALESCE((SELECT sum(failed) FROM load_stats l WHERE l.day = d.day), 0)::int AS loads_failed
      FROM days d ORDER BY d.day DESC`, [q.days])).rows;
    const loads = (await db.query(`SELECT g.slug, sum(l.ok)::int AS ok, sum(l.failed)::int AS failed, CASE WHEN sum(l.ok) > 0 THEN (sum(l.total_ms) / sum(l.ok))::int END AS avg_ms
      FROM load_stats l JOIN games g ON g.id=l.game_id WHERE l.day > (now() AT TIME ZONE 'utc')::date - $1::int GROUP BY g.slug ORDER BY g.slug`, [q.days])).rows;
    // Day-1 and day-7 retention for players whose first session was in the window.
    const retention = (await db.query(`WITH firsts AS (SELECT user_id, min((started_at AT TIME ZONE 'utc')::date) AS d0 FROM game_sessions GROUP BY user_id)
      SELECT count(*)::int AS cohort,
        count(*) FILTER (WHERE d0 <= (now() AT TIME ZONE 'utc')::date - 1)::int AS d1_eligible,
        count(*) FILTER (WHERE d0 <= (now() AT TIME ZONE 'utc')::date - 1 AND EXISTS (SELECT 1 FROM game_sessions s WHERE s.user_id=f.user_id AND (s.started_at AT TIME ZONE 'utc')::date = f.d0 + 1))::int AS d1,
        count(*) FILTER (WHERE d0 <= (now() AT TIME ZONE 'utc')::date - 7)::int AS d7_eligible,
        count(*) FILTER (WHERE d0 <= (now() AT TIME ZONE 'utc')::date - 7 AND EXISTS (SELECT 1 FROM game_sessions s WHERE s.user_id=f.user_id AND (s.started_at AT TIME ZONE 'utc')::date = f.d0 + 7))::int AS d7
      FROM firsts f WHERE d0 > (now() AT TIME ZONE 'utc')::date - $1::int`, [q.days])).rows[0];
    const events = (await db.query(`SELECT name, count(*)::int AS n FROM analytics_events WHERE occurred_at > now() - make_interval(days => $1) GROUP BY name ORDER BY n DESC`, [q.days])).rows;
    const consented = (await db.query(`SELECT count(*)::int AS n FROM (SELECT DISTINCT ON (user_id) analytics FROM consent_records ORDER BY user_id, id DESC) c WHERE analytics`)).rows[0].n;
    const totals = daily.reduce((a, d) => ({ started: a.started + d.started, finished: a.finished + d.finished, ok: a.ok + d.loads_ok, failed: a.failed + d.loads_failed }), { started: 0, finished: 0, ok: 0, failed: 0 });
    const rate = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);
    res.json({
      days: q.days, active,
      loadSuccess: rate(totals.ok, totals.ok + totals.failed), loads: totals.ok + totals.failed,
      startConversion: rate(totals.started, totals.ok), // runs started per game successfully loaded
      finishRate: rate(totals.finished, totals.started),
      retention: { cohort: retention.cohort, d1: rate(retention.d1, retention.d1_eligible), d7: rate(retention.d7, retention.d7_eligible), d1Eligible: retention.d1_eligible, d7Eligible: retention.d7_eligible },
      daily: daily.map((d) => ({ day: d.day, players: d.players, started: d.started, finished: d.finished, loadsOk: d.loads_ok, loadsFailed: d.loads_failed })),
      loadsByGame: loads.map((l) => ({ game: l.slug, ok: l.ok, failed: l.failed, successRate: rate(l.ok, l.ok + l.failed), avgMs: l.avg_ms })),
      events, consentedPlayers: consented,
      notes: 'Active players, conversion and retention come from game sessions (operational data). Product events only include players who opted in to analytics.',
    });
  });

  // ---------- Experiments ----------
  r.get('/admin/experiments', async (req, res) => {
    staff(req);
    const out = await db.query('SELECT key, description, variants, guardrail, status, stop_reason, created_at, started_at, stopped_at FROM experiments ORDER BY created_at DESC');
    res.json({ items: out.rows });
  });

  r.post('/admin/experiments', async (req, res) => {
    const actor = admin(req);
    const body = parse(experimentSchema.extend({ reason }), req.body);
    await withTx(db, async (tx) => {
      const ins = await tx.query('INSERT INTO experiments(key,description,variants,guardrail) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [body.key, body.description, JSON.stringify(body.variants), body.guardrail]);
      if (!ins.rowCount) throw new ApiError(409, 'exists', 'An experiment with that key already exists');
      await audit(tx, actor.id, 'experiment.create', `experiment:${body.key}`, { ...body });
    });
    res.status(201).json({ key: body.key, status: 'draft' });
  });

  r.post('/admin/experiments/:key/:action', async (req, res) => {
    const actor = admin(req);
    const action = parse(z.enum(['start', 'stop']), req.params.action);
    const body = parse(z.object({ reason }), req.body);
    await withTx(db, async (tx) => {
      const e = (await tx.query('SELECT status FROM experiments WHERE key=$1 FOR UPDATE', [req.params.key])).rows[0];
      if (!e) throw notFound('Experiment');
      if (action === 'start' && e.status !== 'draft') throw badRequest('Only a draft experiment can start');
      if (action === 'stop' && e.status !== 'running') throw badRequest('Only a running experiment can stop');
      await tx.query(action === 'start' ? "UPDATE experiments SET status='running', started_at=now() WHERE key=$1" : "UPDATE experiments SET status='stopped', stopped_at=now(), stop_reason=$2 WHERE key=$1", action === 'start' ? [req.params.key] : [req.params.key, body.reason]);
      await audit(tx, actor.id, `experiment.${action}`, `experiment:${req.params.key}`, body);
    });
    res.json({ ok: true });
  });

  /** Results; a guardrail breach stops the experiment automatically and is audited. */
  r.get('/admin/experiments/:key/results', async (req, res) => {
    const actor = staff(req);
    let out = await experimentResults(db, req.params.key as string);
    if (!out) throw notFound('Experiment');
    if (out.status === 'running' && out.breaches.length) {
      await withTx(db, async (tx) => {
        const why = `Guardrail breached: finish rate fell more than ${Math.round(out!.guardrail.maxDrop * 100)}% below control in ${out!.breaches.join(', ')}`;
        await tx.query("UPDATE experiments SET status='stopped', stopped_at=now(), stop_reason=$2 WHERE key=$1 AND status='running'", [req.params.key, why]);
        await audit(tx, actor.id, 'experiment.guardrail_stop', `experiment:${req.params.key}`, { reason: why, arms: out!.arms });
      });
      out = await experimentResults(db, req.params.key as string);
    }
    res.json(out);
  });

  /** A player's variant. Running experiments only; stopped ones fall back to control for everyone. */
  r.get('/experiments/:key', rateLimit('experiment', 120, 60_000), async (req, res) => {
    const u = requireUser(req);
    const e = (await db.query('SELECT key, variants, status FROM experiments WHERE key=$1', [req.params.key])).rows[0];
    if (!e) throw notFound('Experiment');
    if (e.status !== 'running') { res.json({ experiment: e.key, variant: 'control', running: false }); return; }
    const existing = (await db.query('SELECT variant FROM experiment_assignments WHERE experiment_key=$1 AND user_id=$2', [e.key, u.id])).rows[0];
    const variant = existing?.variant ?? bucket(e.key, u.id, e.variants as Experiment['variants']);
    if (!existing) await db.query('INSERT INTO experiment_assignments(experiment_key,user_id,variant) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [e.key, u.id, variant]);
    res.json({ experiment: e.key, variant, running: true });
  });

  return r;
}
