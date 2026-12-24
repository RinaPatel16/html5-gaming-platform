import type pg from 'pg';
import { withTx } from '../db';
import type { ProviderAdapter } from './types';

/** Reachability probe. Injected in tests; the default does a HEAD (falling back to GET) with a short timeout. */
export type Probe = (url: string) => Promise<{ ok: boolean; status: number | null; detail?: string }>;
export const httpProbe: Probe = async (url) => {
  for (const method of ['HEAD', 'GET']) {
    try {
      const res = await fetch(url, { method, redirect: 'follow', signal: AbortSignal.timeout(8000) });
      if (method === 'HEAD' && (res.status === 405 || res.status === 501)) continue;
      return { ok: res.status >= 200 && res.status < 400, status: res.status };
    } catch (e) {
      return { ok: false, status: null, detail: (e as Error).message.slice(0, 200) };
    }
  }
  return { ok: false, status: null };
};

/** Consecutive failed launch checks before a game is quarantined automatically (PRV-004). */
export const QUARANTINE_AFTER = 2;

export interface HealthReport { checked: number; launchFailures: number; thumbFailures: number; quarantined: string[] }

/**
 * Health checks (PRV-004): probes each provider game's launch URL and thumbnail. A game whose launch URL fails
 * QUARANTINE_AFTER times in a row is quarantined (hidden, previous status remembered, audited as the system).
 * A broken thumbnail is reported but does not hide the game. Coming back is a human decision (admin restore).
 */
export async function runHealthChecks(db: pg.Pool, probe: Probe = httpProbe, opts: { providerId?: string } = {}): Promise<HealthReport> {
  const games = await db.query<{ id: string; slug: string; launch_url: string; thumbnail_path: string; status: string }>(
    `SELECT id, slug, launch_url, thumbnail_path, status FROM games WHERE provider_id IS NOT NULL AND launch_url IS NOT NULL AND status IN ('draft','published')
       AND ($1::text IS NULL OR provider_id=$1) ORDER BY slug`, [opts.providerId ?? null]);
  const report: HealthReport = { checked: 0, launchFailures: 0, thumbFailures: 0, quarantined: [] };
  for (const g of games.rows) {
    const [launch, thumb] = await Promise.all([probe(g.launch_url), /^https:\/\//.test(g.thumbnail_path) ? probe(g.thumbnail_path) : Promise.resolve({ ok: true, status: null })]);
    report.checked++;
    if (!launch.ok) report.launchFailures++;
    if (!thumb.ok) report.thumbFailures++;
    await withTx(db, async (tx) => {
      await tx.query('INSERT INTO game_health_checks(game_id,launch_ok,launch_status,thumb_ok,thumb_status,detail) VALUES ($1,$2,$3,$4,$5,$6)',
        [g.id, launch.ok, launch.status, thumb.ok, thumb.status, launch.detail ?? (thumb as { detail?: string }).detail ?? null]);
      if (launch.ok) return;
      const recent = await tx.query<{ launch_ok: boolean }>('SELECT launch_ok FROM game_health_checks WHERE game_id=$1 ORDER BY checked_at DESC, id DESC LIMIT $2', [g.id, QUARANTINE_AFTER]);
      if (recent.rows.length >= QUARANTINE_AFTER && recent.rows.every((r) => !r.launch_ok)) {
        const reason = `Launch URL failed ${QUARANTINE_AFTER} health checks in a row (last status ${launch.status ?? 'no response'})`;
        await tx.query("UPDATE games SET status_before_quarantine=status, status='quarantined', quarantine_reason=$2, quarantined_at=now() WHERE id=$1", [g.id, reason]);
        await tx.query("INSERT INTO audit_logs(actor_id,action,target,details) VALUES (NULL,'game.quarantine',$1,$2)", [`game:${g.slug}`, { reason, automatic: true }]);
        report.quarantined.push(g.slug);
      }
    });
  }
  return report;
}

export async function checkProvider(db: pg.Pool, adapter: ProviderAdapter) {
  let r: { ok: boolean; detail?: string };
  try { r = await adapter.healthCheck(); } catch (e) { r = { ok: false, detail: (e as Error).message.slice(0, 200) }; }
  await db.query('INSERT INTO provider_health(provider_id, ok, detail) VALUES ($1,$2,$3)', [adapter.id, r.ok, r.detail ?? null]);
  return r;
}

/**
 * Licence expiry (PRV-005, LIC-002): published games whose licence has ended are quarantined so they also leave
 * caches, admin lists and collections, not only the filtered catalogue. Returns the slugs it hid.
 */
export async function enforceLicenceExpiry(db: pg.Pool): Promise<string[]> {
  return withTx(db, async (tx) => {
    const hit = await tx.query<{ id: string; slug: string; expires_at: string }>(
      `SELECT g.id, g.slug, l.expires_at::text FROM games g JOIN licences l ON l.id=g.licence_id
       WHERE g.status='published' AND l.expires_at IS NOT NULL AND l.expires_at < CURRENT_DATE FOR UPDATE OF g`);
    for (const g of hit.rows) {
      const reason = `Licence expired on ${g.expires_at}`;
      await tx.query("UPDATE games SET status_before_quarantine=status, status='quarantined', quarantine_reason=$2, quarantined_at=now() WHERE id=$1", [g.id, reason]);
      await tx.query("INSERT INTO audit_logs(actor_id,action,target,details) VALUES (NULL,'game.quarantine',$1,$2)", [`game:${g.slug}`, { reason, automatic: true }]);
    }
    return hit.rows.map((r) => r.slug);
  });
}

/** Catalogue quality report per provider (PRV-006). Only measured numbers; no estimates. */
export async function qualityReport(db: pg.Pool, providerId: string) {
  const counts = await db.query<{ status: string; n: number }>('SELECT status, count(*)::int AS n FROM games WHERE provider_id=$1 GROUP BY status', [providerId]);
  const issues = await db.query(`SELECT g.slug, g.title, g.status,
      (g.description = '') AS no_description, (g.short_description = '') AS no_short_description,
      NOT EXISTS (SELECT 1 FROM game_categories gc WHERE gc.game_id=g.id) AS no_categories,
      (g.licence_id IS NULL) AS no_licence,
      (SELECT NOT h.launch_ok FROM game_health_checks h WHERE h.game_id=g.id ORDER BY h.checked_at DESC, h.id DESC LIMIT 1) AS launch_broken,
      (SELECT NOT h.thumb_ok FROM game_health_checks h WHERE h.game_id=g.id ORDER BY h.checked_at DESC, h.id DESC LIMIT 1) AS thumb_broken,
      g.provider_ads, g.quarantine_reason,
      (SELECT count(*)::int FROM game_sessions s WHERE s.game_id=g.id AND s.status='finished' AND s.finished_at > now() - interval '7 days') AS plays_7d,
      (SELECT COALESCE(sum(failed),0)::int FROM load_stats l WHERE l.game_id=g.id AND l.day > CURRENT_DATE - 7) AS load_failures_7d,
      (SELECT COALESCE(sum(ok),0)::int FROM load_stats l WHERE l.game_id=g.id AND l.day > CURRENT_DATE - 7) AS loads_ok_7d
    FROM games g WHERE g.provider_id=$1 ORDER BY g.title`, [providerId]);
  const last = await db.query('SELECT id, trigger, started_at, finished_at, fetched, created, updated, unchanged, jsonb_array_length(duplicates) AS duplicates, jsonb_array_length(invalid) AS invalid, error FROM provider_sync_runs WHERE provider_id=$1 ORDER BY started_at DESC LIMIT 5', [providerId]);
  const health = await db.query('SELECT checked_at, ok, detail FROM provider_health WHERE provider_id=$1 ORDER BY checked_at DESC LIMIT 1', [providerId]);
  const rows = issues.rows;
  const flag = (k: string) => rows.filter((r) => r[k] === true).length;
  return {
    provider: providerId,
    byStatus: Object.fromEntries(counts.rows.map((r) => [r.status, r.n])),
    issues: { noDescription: flag('no_description'), noCategories: flag('no_categories'), noLicence: flag('no_licence'), launchBroken: flag('launch_broken'), thumbBroken: flag('thumb_broken'), providerAds: flag('provider_ads') },
    games: rows,
    recentRuns: last.rows,
    health: health.rows[0] ?? null,
  };
}
