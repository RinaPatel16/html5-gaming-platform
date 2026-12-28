import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import { createPool, withTx } from './db';
import { migrate } from './migrate';
import { ACHIEVEMENTS, CATEGORIES, COLLECTIONS, CONTRIBUTOR_BADGES, COSMETICS, EDITORIAL, HOUSE_ADS, PLANS, SHOP_ITEMS, FEATURE_FLAGS, FORUM_CATEGORIES, HOMEPAGE_SECTIONS, ORIGINAL_GAMES, RANKING_RULES, SEASONS, SERIES, UPCOMING } from './catalogue';
import { markReleased } from './routes/groups';
import { statSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const gamesDist = join(dirname(fileURLToPath(import.meta.url)), '../../../games/dist');

function measuredSizeKb(slug: string): number {
  // Real measured size of the built game bundle when available; 0 means "not yet measured".
  const dir = join(gamesDist, slug);
  if (!existsSync(dir)) return 0;
  let total = 0;
  for (const f of ['index.html', 'game.js']) if (existsSync(join(dir, f))) total += statSync(join(dir, f)).size;
  return Math.max(1, Math.round(total / 1024));
}

const gamesMedia = join(dirname(fileURLToPath(import.meta.url)), '../../../games/media');
/** Real screenshots captured from the built games (scripts/capture-screenshots.mjs). */
function screenshots(slug: string): string[] {
  const dir = join(gamesMedia, slug);
  return existsSync(dir) ? readdirSync(dir).filter((f) => /^shot-\d+\.png$/.test(f)).sort() : [];
}

/** Idempotent: upserts the taxonomy, original games, achievements and config. */
export async function seedCatalogue(pool: pg.Pool): Promise<void> {
  await withTx(pool, async (tx) => {
    for (const [i, [slug, name, description]] of CATEGORIES.entries()) {
      await tx.query('INSERT INTO categories(slug,name,description,sort) VALUES ($1,$2,$3,$4) ON CONFLICT (slug) DO UPDATE SET name=$2, description=$3, sort=$4', [slug, name, description, i]);
    }
    for (const [slug, title, description] of SERIES) {
      await tx.query('INSERT INTO series(slug,title,description) VALUES ($1,$2,$3) ON CONFLICT (slug) DO UPDATE SET title=$2, description=$3', [slug, title, description]);
    }
    for (const g of ORIGINAL_GAMES) {
      const lic = await tx.query<{ id: string }>(
        `INSERT INTO licences(owner,source,commercial_use,redistribution,modification,ads_allowed,offline_cache,provenance)
         SELECT 'H5 Platform Studio (owner)','original',true,true,true,true,true,$1
         WHERE NOT EXISTS (SELECT 1 FROM games WHERE slug=$2 AND licence_id IS NOT NULL) RETURNING id`,
        [`Original game "${g.title}": code and procedurally drawn art written in-house; no third-party assets, fonts or audio samples.`, g.slug],
      );
      const res = await tx.query<{ id: string }>(
        `INSERT INTO games(slug,title,short_description,description,how_to_play,controls,developer,release_date,status,source,entry_path,thumbnail_path,
           orientation,devices,inputs,session_minutes,difficulty,moods,accessibility,tags,capabilities,verification,min_duration_ms,size_kb,featured,licence_id,ai_disclosure)
         VALUES ($1,$2,$3,$4,$5,$6,'H5 Platform Studio',$7,'published','original',$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,'assets-and-code')
         ON CONFLICT (slug) DO UPDATE SET title=$2, short_description=$3, description=$4, how_to_play=$5, controls=$6, entry_path=$8, thumbnail_path=$9,
           orientation=$10, devices=$11, inputs=$12, session_minutes=$13, difficulty=$14, moods=$15, accessibility=$16, tags=$17, capabilities=$18,
           verification=$19, min_duration_ms=$20, size_kb=$21, licence_id=COALESCE(games.licence_id,$23), ai_disclosure='assets-and-code',
           -- "Updated" badge must mean a real change: only bump updated_at when game content or build size changed.
           -- featured is left alone so an editor's choice survives restarts.
           updated_at = CASE WHEN (games.title, games.short_description, games.description, games.how_to_play, games.controls, games.capabilities, games.size_kb)
             IS DISTINCT FROM ($2, $3, $4, $5, $6::jsonb, $18::text[], $21::int) THEN now() ELSE games.updated_at END
         RETURNING id`,
        [g.slug, g.title, g.short, g.description, g.howToPlay, g.controls, g.releaseDate, `/${g.slug}/index.html`, `/${g.slug}/thumb.svg`,
          g.orientation, g.devices, g.inputs, g.sessionMinutes, g.difficulty, g.moods, g.accessibility, g.tags, g.capabilities,
          g.verification, g.minDurationMs, measuredSizeKb(g.slug), g.featured, lic.rows[0]?.id ?? null],
      );
      const id = res.rows[0]!.id;
      await tx.query('DELETE FROM game_categories WHERE game_id=$1', [id]);
      for (const c of g.categories) await tx.query('INSERT INTO game_categories VALUES ($1,$2)', [id, c]);
      // Originals are only on this site (DIS-021); series and player count drive series pages and filters.
      await tx.query('UPDATE games SET series=$2, players=$3, exclusive=true, variants=$4, default_variant=$5 WHERE id=$1',
        [id, g.series ?? null, g.players ?? 'single', g.variants ?? ['standard'], g.defaultVariant ?? g.variants?.[0] ?? 'standard']);
      for (const [version, date, notes] of g.updates ?? []) {
        await tx.query('INSERT INTO game_updates(game_id,version,notes,published_at) VALUES ($1,$2,$3,$4) ON CONFLICT (game_id,version) DO UPDATE SET notes=$3', [id, version, notes, date]);
      }
      const shots = screenshots(g.slug);
      await tx.query("DELETE FROM game_media WHERE game_id=$1 AND kind='screenshot'", [id]);
      for (const [i, f] of shots.entries()) {
        await tx.query("INSERT INTO game_media(game_id,kind,path,alt,sort) VALUES ($1,'screenshot',$2,$3,$4)", [id, `/${g.slug}/media/${f}`, `${g.title} screenshot ${i + 1} of ${shots.length}`, i]);
      }
    }
    // The mini game player (STU-013) is a game row so its runs have sessions, but it stays hidden: it is never listed
    // and only starts with a player's mini game.
    await tx.query(`INSERT INTO games(slug,title,short_description,description,how_to_play,controls,developer,release_date,status,source,entry_path,thumbnail_path,
        orientation,devices,inputs,session_minutes,difficulty,capabilities,verification,min_duration_ms,size_kb,ai_disclosure)
      VALUES ('mini-maker','Mini game','Plays mini games that players make from templates.','Plays player-made mini games built from our catch and quiz templates. Players choose the settings; no player code runs.',
        'Follow the instructions of each mini game.','{}','H5 Platform Studio','2026-12-24','hidden','original','/mini-maker/index.html','/mini-maker/thumb.svg',
        'portrait','{desktop,mobile,tablet}','{keyboard,mouse,touch}',1,'easy','{pause,mute,score,practice,keyboard,touch,reduced-motion}','plausibility',0,$1,'assets-and-code')
      ON CONFLICT (slug) DO UPDATE SET entry_path=EXCLUDED.entry_path, capabilities=EXCLUDED.capabilities, size_kb=EXCLUDED.size_kb, status='hidden'`, [measuredSizeKb('mini-maker')]);
    for (const [i, [slug, title, description, kind, games]] of COLLECTIONS.entries()) {
      // Seeded once; after that editors own the collection (changes in admin survive restarts).
      const c = await tx.query<{ id: string }>('INSERT INTO collections(slug,title,description,kind,sort) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (slug) DO NOTHING RETURNING id', [slug, title, description, kind, i * 10]);
      const cid = c.rows[0]?.id;
      if (!cid) continue;
      for (const [j, [gs, note]] of games.entries()) {
        await tx.query('INSERT INTO collection_games(collection_id,game_id,sort,note) SELECT $1, id, $3, $4 FROM games WHERE slug=$2 ON CONFLICT DO NOTHING', [cid, gs, j, note]);
      }
    }
    for (const [id, gameSlug, name, description, xp] of ACHIEVEMENTS) {
      await tx.query(
        `INSERT INTO achievements(id,game_id,name,description,xp) VALUES ($1,(SELECT id FROM games WHERE slug=$2),$3,$4,$5)
         ON CONFLICT (id) DO UPDATE SET name=$3, description=$4, xp=$5 WHERE achievements.edited_at IS NULL`, [id, gameSlug, name, description, xp]);
    }
    for (const [key, title, kind, cfg, sort] of HOMEPAGE_SECTIONS) {
      await tx.query('INSERT INTO homepage_sections(key,title,kind,config,sort) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (key) DO NOTHING', [key, title, kind, cfg, sort]);
    }
    for (const p of PLANS) {
      await tx.query('INSERT INTO plans(id,name,period,benefits) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING', [p.id, p.name, p.period, p.benefits]);
    }
    for (const a of HOUSE_ADS) {
      await tx.query(`INSERT INTO ad_creatives(name,format,title,body,link,duration_s,seed_key) VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (seed_key) DO UPDATE SET name=$1, title=$3, body=$4, link=$5, duration_s=$6`, [a.name, a.format, a.title, a.body, a.link, a.durationS, a.key]);
    }
    for (const e of EDITORIAL) {
      await tx.query(`INSERT INTO editorial_items(kind,body,choices,answer,explanation,source,status,seed_key,reviewed_at) VALUES ($1,$2,$3,$4,$5,$6,'approved',$7,now())
        ON CONFLICT (seed_key) DO UPDATE SET body=$2, choices=$3, answer=$4, explanation=$5, source=$6`, [e.kind, e.body, e.choices ?? null, e.answer ?? null, e.explanation ?? null, e.source, e.key]);
    }
    for (const [id, kind, name, description, source, unlockLevel, style] of COSMETICS) {
      await tx.query(`INSERT INTO cosmetic_items(id,kind,name,description,source,unlock_level,style) VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (id) DO UPDATE SET name=$3, description=$4, unlock_level=$6, style=$7`, [id, kind, name, description, source, unlockLevel, style]);
    }
    for (const [id, name, description, style] of CONTRIBUTOR_BADGES) {
      await tx.query(`INSERT INTO cosmetic_items(id,kind,name,description,source,style) VALUES ($1,'badge',$2,$3,'contributor',$4)
        ON CONFLICT (id) DO UPDATE SET name=$2, description=$3, style=$4`, [id, name, description, style]);
    }
    for (const i of SHOP_ITEMS) {
      await tx.query(`INSERT INTO shop_items(id,kind,name,description,cosmetic_item_id,consumable,quantity,price_coins,max_per_user) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        ON CONFLICT (id) DO UPDATE SET name=$3, description=$4`, [i.id, i.kind, i.name, i.description, i.cosmeticItemId ?? null, i.consumable ?? null, i.quantity ?? 1, i.priceCoins, i.maxPerUser ?? null]);
    }
    for (const [i, [slug, name, description, staffOnly]] of FORUM_CATEGORIES.entries()) {
      await tx.query('INSERT INTO forum_categories(slug,name,description,sort,staff_only) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (slug) DO UPDATE SET name=$2, description=$3, sort=$4, staff_only=$5', [slug, name, description, i * 10, staffOnly]);
    }
    // Seasons are seeded once; after that admins own them.
    for (const s of SEASONS) {
      await tx.query('INSERT INTO seasons(id,title,theme,starts_at,ends_at,tiers,challenges) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO NOTHING',
        [s.id, s.title, s.theme, s.startsAt, s.endsAt, JSON.stringify(s.tiers), JSON.stringify(s.challenges)]);
    }
    for (const [version, description, cfg, activeFrom] of RANKING_RULES) {
      await tx.query('INSERT INTO ranking_rules(version,description,config,active_from) VALUES ($1,$2,$3,$4) ON CONFLICT (version) DO NOTHING', [version, description, cfg, activeFrom]);
    }
    for (const [slug, title, description, expected] of UPCOMING) {
      await tx.query("INSERT INTO upcoming_games(slug,title,description,developer,expected) VALUES ($1,$2,$3,'H5 Platform Studio',$4) ON CONFLICT (slug) DO NOTHING", [slug, title, description, expected]);
    }
    // An announced game that is now published closes as released and tells wishlisters (DIS-039).
    for (const { id } of (await tx.query<{ id: string }>("SELECT g.id FROM games g JOIN upcoming_games u ON u.slug=g.slug WHERE u.status='announced' AND g.status='published'")).rows) await markReleased(tx, id);
    for (const [key, enabled, description] of FEATURE_FLAGS) {
      await tx.query('INSERT INTO feature_flags(key,enabled,description) VALUES ($1,$2,$3) ON CONFLICT (key) DO UPDATE SET description=$3', [key, enabled, description]);
    }
  });
}

/** Seeds unless this version already did. Without a version it always seeds. */
export async function seedOncePerVersion(pool: pg.Pool, version?: string): Promise<boolean> {
  if (version && (await pool.query("SELECT 1 FROM settings WHERE key='seeded_version' AND value=to_jsonb($1::text)", [version])).rowCount) return false;
  await seedCatalogue(pool);
  if (version) await pool.query("INSERT INTO settings(key,value) VALUES ('seeded_version',to_jsonb($1::text)) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()", [version]);
  return true;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const pool = createPool();
  (async () => {
    await migrate(pool);
    await seedCatalogue(pool);
    console.log('Seeded categories, original games, achievements, homepage sections and feature flags.');
    // Optional: create a local admin for development. Never runs in production.
    const email = process.env.DEV_ADMIN_EMAIL;
    if (email && process.env.NODE_ENV !== 'production') {
      const { hashPassword } = await import('./security');
      const pw = process.env.DEV_ADMIN_PASSWORD ?? 'dev-admin-password';
      await pool.query(`INSERT INTO users(kind,email,username,display_name,password_hash,role) VALUES ('player',$1,'devadmin','Dev Admin',$2,'admin') ON CONFLICT (email) DO UPDATE SET role='admin'`, [email, await hashPassword(pw)]);
      console.log(`Development admin ready: ${email}`);
    }
  })().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => pool.end());
}
