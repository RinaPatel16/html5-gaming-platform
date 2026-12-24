import { createHash } from 'node:crypto';
import type pg from 'pg';
import { withTx } from '../db';
import { fingerprint, providerGameSchema, type ProviderAdapter, type ProviderGame } from './types';

export interface SyncReport {
  runId?: string; provider: string; fetched: number; created: number; updated: number; unchanged: number;
  duplicates: { providerGameId: string; matches: string }[]; invalid: { providerGameId: string; error: string }[];
}

/** The metadata we keep a version history of (PRV-003). Category order doesn't matter. */
function snapshotOf(g: ProviderGame, knownCats: Set<string>) {
  return {
    title: g.title, shortDescription: g.shortDescription, description: g.description, howToPlay: g.howToPlay, developer: g.developer,
    launchUrl: g.launchUrl, thumbnailUrl: g.thumbnailUrl, categories: g.categories.filter((c) => knownCats.has(c)).sort(), tags: [...g.tags].sort(),
    orientation: g.orientation, devices: [...g.devices].sort(), inputs: [...g.inputs].sort(), ageRating: g.ageRating, sizeKb: g.sizeKb ?? null, providerAds: g.providerAds,
  };
}
const hashOf = (o: object) => createHash('sha256').update(JSON.stringify(o)).digest('hex');

/**
 * Imports a provider catalogue as DRAFT games (PRV-001/PRV-003). Rules:
 *  - refused while the `provider-catalogue` feature flag is off (owner approval gate);
 *  - every record is validated; invalid ones are reported, never stored;
 *  - a title that matches an existing game from another source is reported as a duplicate and skipped;
 *  - re-syncing updates metadata of the provider's own records but never their status, and stores a new
 *    version only when something actually changed (unchanged records are counted, not rewritten);
 *  - every run is recorded in provider_sync_runs, including failures;
 *  - nothing is published automatically: publishing needs a human and a licence (see admin PATCH).
 */
export async function syncProvider(db: pg.Pool, adapter: ProviderAdapter, opts: { force?: boolean; maxPages?: number; trigger?: 'manual' | 'scheduled'; actorId?: string } = {}): Promise<SyncReport> {
  const flag = await db.query<{ enabled: boolean }>("SELECT enabled FROM feature_flags WHERE key='provider-catalogue'");
  if (!flag.rows[0]?.enabled && !opts.force) throw new Error('Provider catalogue is switched off (feature flag provider-catalogue).');
  const run = await db.query<{ id: string }>('INSERT INTO provider_sync_runs(provider_id, trigger, actor_id) VALUES ($1,$2,$3) RETURNING id', [adapter.id, opts.trigger ?? 'manual', opts.actorId ?? null]);
  const report: SyncReport = { runId: run.rows[0]!.id, provider: adapter.id, fetched: 0, created: 0, updated: 0, unchanged: 0, duplicates: [], invalid: [] };
  const finish = (error: string | null) => db.query(
    'UPDATE provider_sync_runs SET finished_at=now(), fetched=$2, created=$3, updated=$4, unchanged=$5, duplicates=$6, invalid=$7, error=$8 WHERE id=$1',
    [report.runId, report.fetched, report.created, report.updated, report.unchanged, JSON.stringify(report.duplicates), JSON.stringify(report.invalid), error]);
  try {
    const knownCats = new Set((await db.query<{ slug: string }>('SELECT slug FROM categories')).rows.map((r) => r.slug));
    let cursor: string | undefined;
    for (let page = 0; page < (opts.maxPages ?? 50); page++) {
      const res = await adapter.listCatalogue(cursor);
      for (const raw of res.games) {
        report.fetched++;
        const parsed = providerGameSchema.safeParse(raw);
        const rawId = String((raw as { providerGameId?: unknown })?.providerGameId ?? '?');
        if (!parsed.success) { report.invalid.push({ providerGameId: rawId, error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') }); continue; }
        await upsertOne(db, adapter, parsed.data, knownCats, report);
      }
      if (!res.nextCursor) break;
      cursor = res.nextCursor;
    }
    await finish(null);
    return report;
  } catch (e) {
    await finish((e as Error).message.slice(0, 500));
    throw e;
  }
}

async function upsertOne(db: pg.Pool, adapter: ProviderAdapter, g: ProviderGame, knownCats: Set<string>, report: SyncReport) {
  const fp = fingerprint(g.title);
  const snap = snapshotOf(g, knownCats);
  const hash = hashOf(snap);
  await withTx(db, async (tx) => {
    const dup = await tx.query<{ slug: string }>('SELECT slug FROM games WHERE fingerprint=$1 AND (provider_id IS DISTINCT FROM $2 OR provider_game_id IS DISTINCT FROM $3) LIMIT 1', [fp, adapter.id, g.providerGameId]);
    const titleDup = dup.rows[0] ?? (await tx.query<{ slug: string }>("SELECT slug FROM games WHERE provider_id IS NULL AND regexp_replace(lower(title), '[^a-z0-9]+', '', 'g') = $1 LIMIT 1", [fp])).rows[0];
    if (titleDup) { report.duplicates.push({ providerGameId: g.providerGameId, matches: titleDup.slug }); return; }
    const existing = await tx.query<{ id: string; metadata_hash: string | null }>('SELECT id, metadata_hash FROM games WHERE provider_id=$1 AND provider_game_id=$2 FOR UPDATE', [adapter.id, g.providerGameId]);
    const cur = existing.rows[0];
    if (cur && cur.metadata_hash === hash) {
      await tx.query('UPDATE games SET provider_synced_at=now() WHERE id=$1', [cur.id]);
      report.unchanged++;
      return;
    }
    const slug = `${adapter.id}-${g.providerGameId}`.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 60);
    const tags = adapter.isFixture ? [...new Set([...g.tags, 'test-fixture'])] : g.tags;
    const up = await tx.query<{ id: string }>(
      `INSERT INTO games(slug,title,short_description,description,how_to_play,developer,release_date,status,source,entry_path,thumbnail_path,orientation,devices,inputs,
         session_minutes,difficulty,age_rating,tags,verification,size_kb,provider_id,provider_game_id,launch_url,fingerprint,provider_synced_at,provider_ads,metadata_hash)
       VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7::date, CURRENT_DATE),'draft','provider','',$8,$9,$10,$11,5,'medium',$12,$13,'none',COALESCE($14,0),$15,$16,$17,$18,now(),$19,$20)
       ON CONFLICT (provider_id, provider_game_id) WHERE provider_id IS NOT NULL DO UPDATE SET title=$2, short_description=$3, description=$4, how_to_play=$5, developer=$6,
         thumbnail_path=$8, orientation=$9, devices=$10, inputs=$11, age_rating=$12, tags=$13, size_kb=COALESCE($14, games.size_kb), launch_url=$17, fingerprint=$18,
         provider_synced_at=now(), provider_ads=$19, metadata_hash=$20
       RETURNING id`,
      [slug, g.title, g.shortDescription, g.description, g.howToPlay, g.developer, g.releaseDate ?? null, g.thumbnailUrl, g.orientation, g.devices, g.inputs,
        g.ageRating, tags, g.sizeKb ?? null, adapter.id, g.providerGameId, g.launchUrl, fp, g.providerAds, hash]);
    const id = up.rows[0]!.id;
    if (cur) report.updated++; else report.created++;
    await tx.query('DELETE FROM game_categories WHERE game_id=$1', [id]);
    for (const c of snap.categories) await tx.query('INSERT INTO game_categories(game_id,category_slug) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, c]);
    const prev = await tx.query<{ version: number; snapshot: Record<string, unknown> }>('SELECT version, snapshot FROM game_versions WHERE game_id=$1 ORDER BY version DESC LIMIT 1', [id]);
    const before = prev.rows[0]?.snapshot ?? {};
    const changed = cur ? Object.keys(snap).filter((k) => JSON.stringify(before[k]) !== JSON.stringify((snap as Record<string, unknown>)[k])) : [];
    await tx.query('INSERT INTO game_versions(game_id,version,snapshot,changed,source) VALUES ($1,$2,$3,$4,$5)', [id, (prev.rows[0]?.version ?? 0) + 1, snap, changed, 'provider-sync']);
  });
}

/** Scheduled sync (PRV-003): runs every adapter while the provider flag is on. Off unless PROVIDER_SYNC_HOURS is set. */
/** One scheduled sync of every registered provider; "switched off" is not an error. */
export async function runProviderSync(db: pg.Pool, adapters: ProviderAdapter[]) {
  for (const a of adapters) await syncProvider(db, a, { trigger: 'scheduled' }).catch((e) => { if (!/switched off/.test(String((e as Error).message))) throw e; });
}

export function startProviderSyncJob(db: pg.Pool, adapters: ProviderAdapter[], everyMs: number, onError: (e: unknown) => void) {
  const t = setInterval(() => {
    for (const a of adapters) syncProvider(db, a, { trigger: 'scheduled' }).catch((e) => { if (!/switched off/.test(String((e as Error).message))) onError(e); });
  }, everyMs);
  t.unref();
  return t;
}
