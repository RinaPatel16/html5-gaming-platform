import type pg from 'pg';
import { withTx } from '../db';
import { fingerprint, providerGameSchema, type ProviderAdapter } from './types';

export interface SyncReport { provider: string; fetched: number; created: number; updated: number; duplicates: { providerGameId: string; matches: string }[]; invalid: { providerGameId: string; error: string }[] }

/**
 * Imports a provider catalogue as DRAFT games (PRV-001/PRV-003). Rules:
 *  - refused while the `provider-catalogue` feature flag is off (owner approval gate);
 *  - every record is validated; invalid ones are reported, never stored;
 *  - a title that matches an existing game from another source is reported as a duplicate and skipped;
 *  - re-syncing updates metadata of the provider's own records but never their status;
 *  - nothing is published automatically: publishing needs a human and a licence (see admin PATCH).
 */
export async function syncProvider(db: pg.Pool, adapter: ProviderAdapter, opts: { force?: boolean; maxPages?: number } = {}): Promise<SyncReport> {
  const flag = await db.query<{ enabled: boolean }>("SELECT enabled FROM feature_flags WHERE key='provider-catalogue'");
  if (!flag.rows[0]?.enabled && !opts.force) throw new Error('Provider catalogue is switched off (feature flag provider-catalogue).');
  const report: SyncReport = { provider: adapter.id, fetched: 0, created: 0, updated: 0, duplicates: [], invalid: [] };
  const knownCats = new Set((await db.query<{ slug: string }>('SELECT slug FROM categories')).rows.map((r) => r.slug));
  let cursor: string | undefined;
  for (let page = 0; page < (opts.maxPages ?? 50); page++) {
    const res = await adapter.listCatalogue(cursor);
    for (const raw of res.games) {
      report.fetched++;
      const parsed = providerGameSchema.safeParse(raw);
      const rawId = String((raw as { providerGameId?: unknown })?.providerGameId ?? '?');
      if (!parsed.success) { report.invalid.push({ providerGameId: rawId, error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') }); continue; }
      const g = parsed.data;
      const fp = fingerprint(g.title);
      await withTx(db, async (tx) => {
        const dup = await tx.query<{ slug: string }>('SELECT slug FROM games WHERE fingerprint=$1 AND (provider_id IS DISTINCT FROM $2 OR provider_game_id IS DISTINCT FROM $3) LIMIT 1', [fp, adapter.id, g.providerGameId]);
        const titleDup = dup.rows[0] ?? (await tx.query<{ slug: string }>("SELECT slug FROM games WHERE provider_id IS NULL AND regexp_replace(lower(title), '[^a-z0-9]+', '', 'g') = $1 LIMIT 1", [fp])).rows[0];
        if (titleDup) { report.duplicates.push({ providerGameId: g.providerGameId, matches: titleDup.slug }); return; }
        const slug = `${adapter.id}-${g.providerGameId}`.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 60);
        const tags = adapter.isFixture ? [...new Set([...g.tags, 'test-fixture'])] : g.tags;
        const up = await tx.query<{ id: string; inserted: boolean }>(
          `INSERT INTO games(slug,title,short_description,description,how_to_play,developer,release_date,status,source,entry_path,thumbnail_path,orientation,devices,inputs,
             session_minutes,difficulty,age_rating,tags,verification,size_kb,provider_id,provider_game_id,launch_url,fingerprint,provider_synced_at)
           VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7::date, CURRENT_DATE),'draft','provider','',$8,$9,$10,$11,5,'medium',$12,$13,'none',COALESCE($14,0),$15,$16,$17,$18,now())
           ON CONFLICT (provider_id, provider_game_id) WHERE provider_id IS NOT NULL DO UPDATE SET title=$2, short_description=$3, description=$4, how_to_play=$5,
             thumbnail_path=$8, orientation=$9, devices=$10, inputs=$11, age_rating=$12, tags=$13, launch_url=$17, fingerprint=$18, provider_synced_at=now()
           RETURNING id, (xmax = 0) AS inserted`,
          [slug, g.title, g.shortDescription, g.description, g.howToPlay, g.developer, g.releaseDate ?? null, g.thumbnailUrl, g.orientation, g.devices, g.inputs,
            g.ageRating, tags, g.sizeKb ?? null, adapter.id, g.providerGameId, g.launchUrl, fp]);
        const row = up.rows[0]!;
        if (row.inserted) report.created++; else report.updated++;
        await tx.query('DELETE FROM game_categories WHERE game_id=$1', [row.id]);
        for (const c of g.categories.filter((c) => knownCats.has(c))) await tx.query('INSERT INTO game_categories(game_id,category_slug) VALUES ($1,$2) ON CONFLICT DO NOTHING', [row.id, c]);
      });
    }
    if (!res.nextCursor) break;
    cursor = res.nextCursor;
  }
  return report;
}
