import { Router, type Request } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requireRole } from '../auth';
import { withTx } from '../db';
import { ApiError, conflict, notFound, parse } from '../http';
import { checkProvider, enforceLicenceExpiry, httpProbe, qualityReport, runHealthChecks, type Probe } from '../providers/ops';
import { adapterById, registeredAdapters } from '../providers/registry';
import { syncProvider } from '../providers/sync';

const reason = z.string().trim().min(2).max(300);
const providerId = z.string().regex(/^[a-z0-9-]{2,40}$/);
const territory = z.string().regex(/^([A-Z]{2}|WORLD)$/, 'Use WORLD or two-letter country codes like IN or GB');
const date = z.string().date();

const licenceBody = z.object({
  title: z.string().trim().min(2).max(120),
  owner: z.string().trim().min(2).max(120),
  source: z.enum(['original', 'provider', 'open-source', 'developer']),
  commercialUse: z.boolean(), redistribution: z.boolean(), modification: z.boolean(), adsAllowed: z.boolean(), offlineCache: z.boolean(),
  territories: z.array(territory).min(1).max(250).default(['WORLD']),
  blockedTerritories: z.array(territory.refine((t) => t !== 'WORLD', 'WORLD cannot be blocked')).max(250).default([]),
  exclusive: z.boolean().default(false),
  startsAt: date.nullable().optional(),
  expiresAt: date.nullable().optional(),
  provenance: z.string().trim().min(2).max(500),
  contractRef: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
}).superRefine((v, ctx) => {
  if (v.territories.includes('WORLD') && v.territories.length > 1) ctx.addIssue({ code: 'custom', message: 'Use either WORLD or a list of countries, not both' });
  if (v.startsAt && v.expiresAt && v.expiresAt < v.startsAt) ctx.addIssue({ code: 'custom', message: 'The licence must end after it starts' });
});

/** Provider operations and licence records (PRV-003..PRV-007, LIC-002). Admin only; every write is audited. */
export function providerRoutes(db: pg.Pool, probe: Probe = httpProbe) {
  const r = Router();
  const admin = (req: Request) => requireRole(req, 'admin');
  const audit = (tx: pg.PoolClient | pg.Pool, actor: string, action: string, target: string, details: object) =>
    tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)', [actor, action, target, details]);

  r.get('/admin/providers', async (req, res) => {
    admin(req);
    const flag = (await db.query<{ enabled: boolean }>("SELECT enabled FROM feature_flags WHERE key='provider-catalogue'")).rows[0]?.enabled ?? false;
    const items = [];
    for (const a of registeredAdapters()) {
      const last = await db.query('SELECT trigger, started_at, finished_at, fetched, created, updated, unchanged, jsonb_array_length(duplicates) AS duplicates, jsonb_array_length(invalid) AS invalid, error FROM provider_sync_runs WHERE provider_id=$1 ORDER BY started_at DESC LIMIT 1', [a.id]);
      const health = await db.query('SELECT checked_at, ok, detail FROM provider_health WHERE provider_id=$1 ORDER BY checked_at DESC LIMIT 1', [a.id]);
      const games = await db.query('SELECT status, count(*)::int AS n FROM games WHERE provider_id=$1 GROUP BY status', [a.id]);
      items.push({ id: a.id, name: a.name, fixture: a.isFixture, lastRun: last.rows[0] ?? null, health: health.rows[0] ?? null, games: Object.fromEntries(games.rows.map((g) => [g.status, g.n])) });
    }
    res.json({ enabled: flag, items });
  });

  r.post('/admin/providers/:id/sync', async (req, res) => {
    const u = admin(req);
    const a = adapterById(parse(providerId, req.params.id));
    if (!a) throw notFound('Provider');
    const b = parse(z.object({ reason }), req.body);
    let report;
    try { report = await syncProvider(db, a, { trigger: 'manual', actorId: u.id }); }
    catch (e) { if (/switched off/.test((e as Error).message)) throw conflict('The provider catalogue is switched off. Turn on the provider-catalogue flag first.'); throw e; }
    await audit(db, u.id, 'provider.sync', `provider:${a.id}`, { reason: b.reason, runId: report.runId, created: report.created, updated: report.updated });
    res.json(report);
  });

  r.post('/admin/providers/:id/health', async (req, res) => {
    const u = admin(req);
    const a = adapterById(parse(providerId, req.params.id));
    if (!a) throw notFound('Provider');
    const b = parse(z.object({ reason }), req.body);
    const provider = await checkProvider(db, a);
    const games = await runHealthChecks(db, probe, { providerId: a.id });
    await audit(db, u.id, 'provider.health', `provider:${a.id}`, { reason: b.reason, ...games });
    res.json({ provider, games });
  });

  r.get('/admin/providers/:id/report', async (req, res) => {
    admin(req);
    res.json(await qualityReport(db, parse(providerId, req.params.id)));
  });

  r.get('/admin/games/:slug/versions', async (req, res) => {
    admin(req);
    const out = await db.query('SELECT v.version, v.changed, v.snapshot, v.source, v.created_at FROM game_versions v JOIN games g ON g.id=v.game_id WHERE g.slug=$1 ORDER BY v.version DESC LIMIT 50', [req.params.slug]);
    res.json({ items: out.rows });
  });

  /** Bring a quarantined game back to the status it had, once a person has checked it. Rights still apply on publish. */
  r.post('/admin/games/:slug/restore', async (req, res) => {
    const u = admin(req);
    const b = parse(z.object({ reason }), req.body);
    const out = await withTx(db, async (tx) => {
      const g = await tx.query('SELECT id, slug, status, status_before_quarantine, licence_id, quarantine_reason FROM games WHERE slug=$1 FOR UPDATE', [req.params.slug]);
      const row = g.rows[0];
      if (!row) throw notFound('Game');
      if (row.status !== 'quarantined') throw conflict('This game is not quarantined');
      const to = row.status_before_quarantine === 'published' ? 'published' : 'draft';
      if (to === 'published') {
        const ok = row.licence_id ? (await tx.query("SELECT (expires_at IS NULL OR expires_at >= CURRENT_DATE) AND (starts_at IS NULL OR starts_at <= CURRENT_DATE) AS ok FROM licences WHERE id=$1", [row.licence_id])).rows[0]?.ok : false;
        if (!ok) throw new ApiError(409, 'licence_expired', 'The licence does not allow this game to be shown. Renew it first.');
      }
      await tx.query('UPDATE games SET status=$2, status_before_quarantine=NULL, quarantine_reason=NULL, quarantined_at=NULL, updated_at=now() WHERE id=$1', [row.id, to]);
      await audit(tx, u.id, 'game.restore', `game:${row.slug}`, { reason: b.reason, from: 'quarantined', to, quarantineReason: row.quarantine_reason });
      return { slug: row.slug, status: to };
    });
    res.json(out);
  });

  // ---------- Licence records (PRV-005, LIC-001/LIC-002) ----------
  const licenceView = (l: Record<string, any>) => ({
    id: l.id, title: l.title, owner: l.owner, source: l.source, commercialUse: l.commercial_use, redistribution: l.redistribution, modification: l.modification,
    adsAllowed: l.ads_allowed, offlineCache: l.offline_cache, territories: l.territories, blockedTerritories: l.blocked_territories, exclusive: l.exclusive,
    startsAt: l.starts_at, expiresAt: l.expires_at, provenance: l.provenance, contractRef: l.contract_ref, notes: l.notes, games: l.games ?? [],
    state: l.expired ? 'expired' : l.not_started ? 'not-started' : l.expiring ? 'expiring' : 'active',
  });
  const LICENCE_SELECT = `SELECT l.*, l.starts_at::text AS starts_at, l.expires_at::text AS expires_at,
      (l.expires_at IS NOT NULL AND l.expires_at < CURRENT_DATE) AS expired, (l.starts_at IS NOT NULL AND l.starts_at > CURRENT_DATE) AS not_started,
      (l.expires_at IS NOT NULL AND l.expires_at >= CURRENT_DATE AND l.expires_at <= CURRENT_DATE + 30) AS expiring,
      COALESCE((SELECT array_agg(g.slug ORDER BY g.slug) FROM games g WHERE g.licence_id=l.id), '{}') AS games FROM licences l`;

  r.get('/admin/licences', async (req, res) => {
    admin(req);
    const q = parse(z.object({ state: z.enum(['expiring', 'expired', 'all']).default('all') }), req.query);
    const where = q.state === 'expiring' ? ' WHERE l.expires_at BETWEEN CURRENT_DATE AND CURRENT_DATE + 30' : q.state === 'expired' ? ' WHERE l.expires_at < CURRENT_DATE' : '';
    const out = await db.query(`${LICENCE_SELECT}${where} ORDER BY l.expires_at NULLS LAST, l.created_at DESC LIMIT 500`);
    res.json({ items: out.rows.map(licenceView) });
  });

  r.post('/admin/licences', async (req, res) => {
    const u = admin(req);
    const b = parse(licenceBody.and(z.object({ reason })), req.body);
    const id = await withTx(db, async (tx) => {
      const ins = await tx.query(`INSERT INTO licences(title,owner,source,commercial_use,redistribution,modification,ads_allowed,offline_cache,territories,blocked_territories,exclusive,starts_at,expires_at,provenance,contract_ref,notes)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
        [b.title, b.owner, b.source, b.commercialUse, b.redistribution, b.modification, b.adsAllowed, b.offlineCache, b.territories, b.blockedTerritories, b.exclusive, b.startsAt ?? null, b.expiresAt ?? null, b.provenance, b.contractRef ?? null, b.notes ?? null]);
      await audit(tx, u.id, 'licence.create', `licence:${ins.rows[0].id}`, { reason: b.reason, title: b.title, territories: b.territories, expiresAt: b.expiresAt ?? null });
      return ins.rows[0].id as string;
    });
    res.status(201).json(licenceView((await db.query(`${LICENCE_SELECT} WHERE l.id=$1`, [id])).rows[0]));
  });

  r.patch('/admin/licences/:id', async (req, res) => {
    const u = admin(req);
    const id = parse(z.string().uuid(), req.params.id);
    const b = parse(z.object({ reason, territories: licenceBody.shape.territories.optional(), blockedTerritories: licenceBody.shape.blockedTerritories.optional(),
      startsAt: date.nullable().optional(), expiresAt: date.nullable().optional(), adsAllowed: z.boolean().optional(), offlineCache: z.boolean().optional(),
      contractRef: z.string().trim().max(120).nullable().optional(), notes: z.string().trim().max(1000).nullable().optional() }), req.body);
    if (b.territories?.includes('WORLD') && b.territories.length > 1) throw new ApiError(400, 'bad_request', 'Use either WORLD or a list of countries, not both');
    await withTx(db, async (tx) => {
      const before = await tx.query(`${LICENCE_SELECT} WHERE l.id=$1 FOR UPDATE OF l`, [id]);
      if (!before.rows[0]) throw notFound('Licence');
      const set = (v: unknown) => v !== undefined;
      await tx.query(`UPDATE licences SET territories=CASE WHEN $2 THEN $3 ELSE territories END, blocked_territories=CASE WHEN $4 THEN $5 ELSE blocked_territories END,
          starts_at=CASE WHEN $6 THEN $7::date ELSE starts_at END, expires_at=CASE WHEN $8 THEN $9::date ELSE expires_at END,
          ads_allowed=COALESCE($10, ads_allowed), offline_cache=COALESCE($11, offline_cache),
          contract_ref=CASE WHEN $12 THEN $13 ELSE contract_ref END, notes=CASE WHEN $14 THEN $15 ELSE notes END, updated_at=now() WHERE id=$1`,
        [id, set(b.territories), b.territories ?? null, set(b.blockedTerritories), b.blockedTerritories ?? null, set(b.startsAt), b.startsAt ?? null, set(b.expiresAt), b.expiresAt ?? null,
          b.adsAllowed ?? null, b.offlineCache ?? null, set(b.contractRef), b.contractRef ?? null, set(b.notes), b.notes ?? null]);
      const after = await tx.query(`${LICENCE_SELECT} WHERE l.id=$1`, [id]);
      await audit(tx, u.id, 'licence.update', `licence:${id}`, { reason: b.reason, before: licenceView(before.rows[0]), after: licenceView(after.rows[0]) });
    });
    const hidden = await enforceLicenceExpiry(db);
    res.json({ ...licenceView((await db.query(`${LICENCE_SELECT} WHERE l.id=$1`, [id])).rows[0]), quarantined: hidden });
  });

  r.put('/admin/games/:slug/licence', async (req, res) => {
    const u = admin(req);
    const b = parse(z.object({ licenceId: z.string().uuid(), reason }), req.body);
    await withTx(db, async (tx) => {
      const g = await tx.query('SELECT id, slug, licence_id, provider_id FROM games WHERE slug=$1 FOR UPDATE', [req.params.slug]);
      if (!g.rows[0]) throw notFound('Game');
      if (!(await tx.query('SELECT 1 FROM licences WHERE id=$1', [b.licenceId])).rowCount) throw notFound('Licence');
      await tx.query('UPDATE games SET licence_id=$2 WHERE id=$1', [g.rows[0].id, b.licenceId]);
      await audit(tx, u.id, 'game.licence', `game:${g.rows[0].slug}`, { reason: b.reason, before: g.rows[0].licence_id, after: b.licenceId });
    });
    res.status(204).end();
  });

  return r;
}
