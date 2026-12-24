import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import express, { Router, type Request } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requirePlayer, requireRole, requireUser } from '../auth';
import { config } from '../config';
import { withTx } from '../db';
import { ApiError, badRequest, conflict, forbidden, notFound, parse, rateLimit } from '../http';
import { notify } from '../services/engagement';
import { markReleased, notifyFollowers } from './groups';
import { verifyIdentity } from '../services/identity';
import { DATA_LIMITS } from './devservices';
import { BUILDS_DIR, certifyBuild, checkBuild, confusable, DEFAULT_DEV_RULES, RESERVED_NAMES, storeBuild, type DevRules } from '../services/devbuilds';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { emitPartnerEvent } from '../services/partners';

export const DEV_TERMS_VERSION = 'draft-2026-12';
const SLUG = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/, 'Use 3 to 40 lowercase letters, digits and dashes');
const GAME_SLUG = z.string().regex(/^[a-z0-9-]{2,60}$/);
const VERSION = z.string().regex(/^\d+\.\d+\.\d+$/, 'Use a version like 1.0.0');
type Role = 'owner' | 'admin' | 'developer' | 'viewer';
const RANK: Record<Role, number> = { viewer: 0, developer: 1, admin: 2, owner: 3 };

/** Actionable reasons a reviewer can pick (DEV-005). Each tells the developer what to fix. */
export const REJECTION_REASONS: Record<string, string> = {
  'crashes': 'The game stops working or shows errors during normal play. Check the browser console on a phone and a computer.',
  'mobile': 'The game does not fit or cannot be played on a phone. Test at 360 px wide with touch only.',
  'controls': 'Controls are unclear or do not respond. Add short instructions and make every action reachable by keyboard or touch.',
  'performance': 'The game loads or runs too slowly. Shrink images and audio and avoid heavy work every frame.',
  'accessibility': 'Text is too small or low contrast, or there is flashing. Follow the accessibility checklist in the developer guide.',
  'rights': 'We could not confirm you have the rights to every asset. List where art, audio, fonts and code come from and their licences.',
  'copied': 'The game copies an existing game, brand or characters. Submit an original idea and art.',
  'content': 'The content breaks the content rules (for example violence, hate or adult content). See the content guidelines.',
  'metadata': 'The title, description or pictures do not match the game. Describe what the player actually does.',
  'tracking': 'The game includes ads, tracking or outside requests. Games on Joyloop must not load anything from other sites.',
  'other': 'See the reviewer notes for details.',
};

const sign = (body: string) => createHmac('sha256', config.tokenSecret).update(`preview:${body}`).digest('base64url');
/** A short-lived token that lets one viewer play one build without it being public (DEV-004 preview, DEV-011 playtest). */
export function previewToken(buildId: string, userId: string, minutes = 60) {
  const body = `${buildId}.${userId}.${Date.now() + minutes * 60_000}`;
  return `${Buffer.from(body).toString('base64url')}.${sign(body)}`;
}
export function readPreviewToken(token: string | undefined, userId: string): string | null {
  if (!token) return null;
  const [b64, sig] = token.split('.');
  if (!b64 || !sig) return null;
  const body = Buffer.from(b64, 'base64url').toString();
  const want = Buffer.from(sign(body)), got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const [buildId, uid, exp] = body.split('.');
  if (uid !== userId || Number(exp) < Date.now()) return null;
  return buildId ?? null;
}
export const buildEntry = (buildId: string) => `/dev/${buildId}/index.html`;
const thumbOf = (b: { id: string; check_report?: { thumbnail?: string | null } }) => (b.check_report?.thumbnail ? `/dev/${b.id}/${b.check_report.thumbnail}` : '/dev-placeholder.svg');

async function devRules(db: pg.Pool | pg.PoolClient): Promise<DevRules> {
  const r = await db.query<{ value: Partial<DevRules> }>("SELECT value FROM settings WHERE key='devRules'");
  return { ...DEFAULT_DEV_RULES, ...(r.rows[0]?.value ?? {}) };
}

/** Developer platform (DEV-001..005, DEV-011, DEV-013, DEV-016, CMP-001) and its admin side (ADM-012). */
export function developerRoutes(db: pg.Pool) {
  const r = Router();
  const audit = (tx: pg.PoolClient | pg.Pool, actor: string, action: string, target: string, details: object) =>
    tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)', [actor, action, target, details]);
  const portalOn = async () => !!(await db.query<{ enabled: boolean }>("SELECT enabled FROM feature_flags WHERE key='developer-portal'")).rows[0]?.enabled;
  const requireDev = async (req: Request) => {
    const u = requirePlayer(req);
    if (!(await portalOn())) throw new ApiError(404, 'not_found', 'The developer portal is not open yet');
    const d = (await db.query('SELECT * FROM developers WHERE user_id=$1', [u.id])).rows[0];
    if (!d) throw forbidden('Register as a developer first');
    if (d.status === 'suspended') throw forbidden('Your developer account is suspended');
    return { u, d };
  };
  const roleIn = async (userId: string, studioId: string): Promise<Role | null> =>
    ((await db.query<{ role: Role }>('SELECT role FROM studio_members WHERE studio_id=$1 AND user_id=$2', [studioId, userId])).rows[0]?.role) ?? null;
  const needRole = async (userId: string, studioId: string, min: Role) => {
    const role = await roleIn(userId, studioId);
    if (!role) throw notFound('Studio');
    if (RANK[role] < RANK[min]) throw forbidden(`You need the ${min} role in this studio`);
    return role;
  };
  const gameOf = async (devGameId: string) => {
    const g = (await db.query(`SELECT dg.*, g.slug, g.title, g.status AS game_status, s.name AS studio_name FROM dev_games dg JOIN games g ON g.id=dg.game_id JOIN studios s ON s.id=dg.studio_id WHERE dg.id=$1`, [devGameId])).rows[0];
    if (!g) throw notFound('Game');
    return g;
  };
  const buildOf = async (buildId: string) => {
    const b = (await db.query(`SELECT b.*, dg.studio_id, dg.game_id, g.slug FROM dev_builds b JOIN dev_games dg ON dg.id=b.dev_game_id JOIN games g ON g.id=dg.game_id WHERE b.id=$1`, [buildId])).rows[0];
    if (!b) throw notFound('Build');
    return b;
  };
  /** Name rules (DEV-001): no reserved or staff-like names, and nothing confusable with another developer or studio. */
  const assertName = async (name: string, slug: string, exceptUser?: string) => {
    for (const v of [name, slug]) {
      const c = confusable(v);
      if (RESERVED_NAMES.some((r) => c.includes(confusable(r)))) throw badRequest('That name is reserved or looks like an official account');
    }
    const others = await db.query<{ n: string }>('SELECT display_name AS n FROM developers WHERE user_id IS DISTINCT FROM $1 UNION SELECT name FROM studios UNION SELECT DISTINCT developer FROM games', [exceptUser ?? null]);
    const mine = confusable(name);
    if (others.rows.some((o) => confusable(o.n) === mine)) throw conflict('That name is too close to an existing developer or studio');
  };

  /* ---------- Developer accounts and studios ---------- */

  r.post('/dev/register', rateLimit('dev-register', 5, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    if (!(await portalOn())) throw new ApiError(404, 'not_found', 'The developer portal is not open yet');
    const b = parse(z.object({ slug: SLUG, displayName: z.string().trim().min(3).max(40), bio: z.string().max(600).default(''), website: z.string().url().regex(/^https:\/\//, 'Use an https:// address').nullable().default(null), agreeTerms: z.literal(true) }), req.body);
    const me = (await db.query<{ age_band: string | null; managed_by: string | null }>('SELECT age_band, managed_by FROM users WHERE id=$1', [u.id])).rows[0]!;
    if (me.managed_by || me.age_band !== '18+') throw forbidden('Developer accounts are for adults (18 and over)');
    await assertName(b.displayName, b.slug, u.id);
    await withTx(db, async (tx) => {
      if ((await tx.query('SELECT 1 FROM developers WHERE user_id=$1', [u.id])).rowCount) throw conflict('You are already a developer');
      if ((await tx.query('SELECT 1 FROM developers WHERE slug=$1 UNION SELECT 1 FROM studios WHERE slug=$1', [b.slug])).rowCount) throw conflict('That address is taken');
      await tx.query('INSERT INTO developers(user_id,slug,display_name,bio,website,agreed_terms_version) VALUES ($1,$2,$3,$4,$5,$6)', [u.id, b.slug, b.displayName, b.bio, b.website, DEV_TERMS_VERSION]);
      const s = (await tx.query<{ id: string }>('INSERT INTO studios(slug,name,created_by) VALUES ($1,$2,$3) RETURNING id', [b.slug, b.displayName, u.id])).rows[0]!;
      await tx.query("INSERT INTO studio_members(studio_id,user_id,role) VALUES ($1,$2,'owner')", [s.id, u.id]);
    });
    res.status(201).json({ slug: b.slug, profileUrl: `/developers/${b.slug}` });
  });

  r.get('/dev/me', async (req, res) => {
    const { u, d } = await requireDev(req);
    const studios = await db.query(`SELECT s.id, s.slug, s.name, m.role FROM studio_members m JOIN studios s ON s.id=m.studio_id WHERE m.user_id=$1 ORDER BY s.name`, [u.id]);
    const games = await db.query(`SELECT dg.id, dg.studio_id, g.slug, g.title, g.status, dg.live_build_id, dg.rollout_build_id, dg.rollout_percent, dg.allow_distribution,
        (SELECT json_agg(json_build_object('id', b.id, 'version', b.version, 'status', b.status, 'createdAt', b.created_at, 'rejectionReasons', b.rejection_reasons) ORDER BY b.created_at DESC) FROM dev_builds b WHERE b.dev_game_id=dg.id) AS builds
      FROM dev_games dg JOIN games g ON g.id=dg.game_id WHERE dg.studio_id IN (SELECT studio_id FROM studio_members WHERE user_id=$1) ORDER BY g.title`, [u.id]);
    res.json({ developer: { slug: d.slug, displayName: d.display_name, bio: d.bio, website: d.website, verified: !!d.verified_at, termsVersion: d.agreed_terms_version }, studios: studios.rows, games: games.rows, rules: await devRules(db), rejectionReasons: REJECTION_REASONS });
  });

  r.patch('/dev/me', async (req, res) => {
    const { u, d } = await requireDev(req);
    const b = parse(z.object({ displayName: z.string().trim().min(3).max(40).optional(), bio: z.string().max(600).optional(), website: z.string().url().regex(/^https:\/\//).nullable().optional() }), req.body);
    if (b.displayName && b.displayName !== d.display_name) await assertName(b.displayName, d.slug, u.id);
    // A new name has to be checked again before it carries the verified badge.
    await db.query(`UPDATE developers SET display_name=COALESCE($2,display_name), bio=COALESCE($3,bio), website=CASE WHEN $5 THEN $4 ELSE website END,
      verified_at=CASE WHEN $2::text IS NOT NULL AND $2 <> display_name THEN NULL ELSE verified_at END WHERE user_id=$1`, [u.id, b.displayName ?? null, b.bio ?? null, b.website ?? null, b.website !== undefined]);
    res.json({ ok: true });
  });

  /** Public developer page (DEV-001). Shows only published games. */
  r.get('/developers/:slug', async (req, res) => {
    const d = (await db.query("SELECT user_id, slug, display_name, bio, website, verified_at FROM developers WHERE slug=$1 AND status='active'", [req.params.slug])).rows[0];
    if (!d) throw notFound('Developer');
    const games = await db.query(`SELECT g.slug, g.title, g.short_description, g.thumbnail_path FROM dev_games dg JOIN games g ON g.id=dg.game_id
      JOIN studio_members m ON m.studio_id=dg.studio_id AND m.user_id=$1 WHERE g.status='published' ORDER BY g.title`, [d.user_id]);
    res.json({ slug: d.slug, displayName: d.display_name, bio: d.bio, website: d.website, verified: !!d.verified_at,
      games: games.rows.map((g) => ({ slug: g.slug, title: g.title, shortDescription: g.short_description, thumbnailUrl: `${config.gamesOrigin}${g.thumbnail_path}` })) });
  });

  r.post('/dev/studios', async (req, res) => {
    const { u } = await requireDev(req);
    const b = parse(z.object({ slug: SLUG, name: z.string().trim().min(3).max(60) }), req.body);
    await assertName(b.name, b.slug, u.id);
    const id = await withTx(db, async (tx) => {
      if ((await tx.query('SELECT 1 FROM developers WHERE slug=$1 UNION SELECT 1 FROM studios WHERE slug=$1', [b.slug])).rowCount) throw conflict('That address is taken');
      const s = (await tx.query<{ id: string }>('INSERT INTO studios(slug,name,created_by) VALUES ($1,$2,$3) RETURNING id', [b.slug, b.name, u.id])).rows[0]!;
      await tx.query("INSERT INTO studio_members(studio_id,user_id,role) VALUES ($1,$2,'owner')", [s.id, u.id]);
      return s.id;
    });
    res.status(201).json({ id });
  });

  r.get('/dev/studios/:id/members', async (req, res) => {
    const { u } = await requireDev(req);
    const id = parse(z.string().uuid(), req.params.id);
    await needRole(u.id, id, 'viewer');
    res.json({ items: (await db.query('SELECT u.username, d.display_name, m.role, m.added_at FROM studio_members m JOIN users u ON u.id=m.user_id LEFT JOIN developers d ON d.user_id=m.user_id WHERE m.studio_id=$1 ORDER BY m.role, u.username', [id])).rows });
  });

  r.post('/dev/studios/:id/members', async (req, res) => {
    const { u } = await requireDev(req);
    const id = parse(z.string().uuid(), req.params.id);
    const b = parse(z.object({ username: z.string().min(2).max(40), role: z.enum(['admin', 'developer', 'viewer']) }), req.body);
    const mine = await needRole(u.id, id, 'admin');
    if (b.role === 'admin' && mine !== 'owner') throw forbidden('Only the owner can add admins');
    const t = (await db.query<{ user_id: string }>("SELECT d.user_id FROM developers d JOIN users u ON u.id=d.user_id WHERE lower(u.username)=lower($1) AND d.status='active'", [b.username])).rows[0];
    if (!t) throw notFound('Developer (they need a developer account first)');
    await withTx(db, async (tx) => {
      const ins = await tx.query('INSERT INTO studio_members(studio_id,user_id,role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [id, t.user_id, b.role]);
      if (!ins.rowCount) throw conflict('Already a member');
      await audit(tx, u.id, 'studio.member.add', `studio:${id}`, { user: t.user_id, role: b.role });
      await notify(tx, t.user_id, { kind: 'studio', title: 'You were added to a studio', link: '/developers', dedupeKey: `studio:${id}:${t.user_id}` });
    });
    res.status(201).json({ ok: true });
  });

  r.patch('/dev/studios/:id/members/:username', async (req, res) => {
    const { u } = await requireDev(req);
    const id = parse(z.string().uuid(), req.params.id);
    const b = parse(z.object({ role: z.enum(['admin', 'developer', 'viewer']) }), req.body);
    const mine = await needRole(u.id, id, 'admin');
    const t = (await db.query<{ user_id: string; role: Role }>('SELECT m.user_id, m.role FROM studio_members m JOIN users u ON u.id=m.user_id WHERE m.studio_id=$1 AND lower(u.username)=lower($2)', [id, req.params.username])).rows[0];
    if (!t) throw notFound('Member');
    if (t.role === 'owner') throw forbidden('Transfer ownership instead');
    if ((t.role === 'admin' || b.role === 'admin') && mine !== 'owner') throw forbidden('Only the owner can change admins');
    await db.query('UPDATE studio_members SET role=$3 WHERE studio_id=$1 AND user_id=$2', [id, t.user_id, b.role]);
    await audit(db, u.id, 'studio.member.role', `studio:${id}`, { user: t.user_id, role: b.role });
    res.json({ ok: true });
  });

  r.delete('/dev/studios/:id/members/:username', async (req, res) => {
    const { u } = await requireDev(req);
    const id = parse(z.string().uuid(), req.params.id);
    const t = (await db.query<{ user_id: string; role: Role }>('SELECT m.user_id, m.role FROM studio_members m JOIN users u ON u.id=m.user_id WHERE m.studio_id=$1 AND lower(u.username)=lower($2)', [id, req.params.username])).rows[0];
    if (!t) throw notFound('Member');
    if (t.role === 'owner') throw forbidden('The owner cannot be removed; transfer ownership first');
    if (t.user_id !== u.id) { const mine = await needRole(u.id, id, 'admin'); if (t.role === 'admin' && mine !== 'owner') throw forbidden('Only the owner can remove admins'); }
    await db.query('DELETE FROM studio_members WHERE studio_id=$1 AND user_id=$2', [id, t.user_id]);
    await audit(db, u.id, 'studio.member.remove', `studio:${id}`, { user: t.user_id });
    res.status(204).end();
  });

  /** Ownership transfer (DEV-002): only to an existing studio admin; the old owner becomes an admin. */
  r.post('/dev/studios/:id/transfer', async (req, res) => {
    const { u } = await requireDev(req);
    const id = parse(z.string().uuid(), req.params.id);
    const b = parse(z.object({ username: z.string().min(2).max(40), password: z.string().min(1).max(200) }), req.body);
    if ((await needRole(u.id, id, 'owner')) !== 'owner') throw forbidden('Only the owner can transfer the studio');
    const { verifyPassword } = await import('../security');
    const pw = (await db.query<{ password_hash: string | null }>('SELECT password_hash FROM users WHERE id=$1', [u.id])).rows[0];
    if (!(await verifyPassword(b.password, pw?.password_hash ?? null))) throw badRequest('Password is incorrect');
    await withTx(db, async (tx) => {
      const t = (await tx.query<{ user_id: string; role: Role }>('SELECT m.user_id, m.role FROM studio_members m JOIN users u ON u.id=m.user_id WHERE m.studio_id=$1 AND lower(u.username)=lower($2) FOR UPDATE', [id, b.username])).rows[0];
      if (!t || t.role !== 'admin') throw badRequest('The new owner must already be an admin of this studio');
      await tx.query("UPDATE studio_members SET role='admin' WHERE studio_id=$1 AND user_id=$2", [id, u.id]);
      await tx.query("UPDATE studio_members SET role='owner' WHERE studio_id=$1 AND user_id=$2", [id, t.user_id]);
      await audit(tx, u.id, 'studio.transfer', `studio:${id}`, { to: t.user_id });
      await notify(tx, t.user_id, { kind: 'studio', title: 'You are now the owner of a studio', link: '/developers', dedupeKey: `studio-owner:${id}:${t.user_id}:${Date.now()}` });
    });
    res.json({ ok: true });
  });

  /* ---------- Games and builds ---------- */

  const gameMeta = z.object({
    title: z.string().trim().min(2).max(60), shortDescription: z.string().trim().min(10).max(160), description: z.string().trim().min(20).max(4000),
    howToPlay: z.string().trim().min(10).max(1000), category: z.string().regex(/^[a-z0-9-]{2,40}$/),
    tags: z.array(z.string().regex(/^[a-z0-9-]{2,30}$/)).max(10).default([]), orientation: z.enum(['portrait', 'landscape', 'any']),
    devices: z.array(z.enum(['desktop', 'mobile', 'tablet'])).min(1), inputs: z.array(z.enum(['keyboard', 'touch', 'mouse', 'gamepad'])).min(1),
    sessionMinutes: z.number().int().min(1).max(240), difficulty: z.enum(['easy', 'medium', 'hard']), ageRating: z.enum(['all', '7+', '12+', '16+']).default('all'),
  });

  r.post('/dev/studios/:id/games', async (req, res) => {
    const { u } = await requireDev(req);
    const id = parse(z.string().uuid(), req.params.id);
    await needRole(u.id, id, 'developer');
    const b = parse(gameMeta.extend({ slug: GAME_SLUG, rightsStatement: z.string().trim().min(30).max(3000), aiDisclosure: z.enum(['none', 'assets', 'code', 'assets-and-code']), aiNotes: z.string().max(600).default('') }), req.body);
    if (!(await db.query('SELECT 1 FROM categories WHERE slug=$1', [b.category])).rowCount) throw badRequest('Unknown category');
    const studio = (await db.query<{ name: string }>('SELECT name FROM studios WHERE id=$1', [id])).rows[0]!;
    const out = await withTx(db, async (tx) => {
      if ((await tx.query('SELECT 1 FROM games WHERE slug=$1', [b.slug])).rowCount) throw conflict('That game address is taken');
      const g = (await tx.query<{ id: string }>(`INSERT INTO games(slug,title,short_description,description,how_to_play,controls,developer,release_date,status,source,entry_path,thumbnail_path,orientation,devices,inputs,session_minutes,difficulty,age_rating,tags,capabilities,verification,size_kb)
        VALUES ($1,$2,$3,$4,$5,'{}',$6,current_date,'draft','developer','/dev/pending/index.html','/dev/pending/thumb.svg',$7,$8,$9,$10,$11,$12,$13,'{}','none',0) RETURNING id`,
        [b.slug, b.title, b.shortDescription, b.description, b.howToPlay, studio.name, b.orientation, b.devices, b.inputs, b.sessionMinutes, b.difficulty, b.ageRating, b.tags])).rows[0]!;
      await tx.query('INSERT INTO game_categories(game_id,category_slug) VALUES ($1,$2)', [g.id, b.category]);
      const dg = (await tx.query<{ id: string }>('INSERT INTO dev_games(studio_id,game_id,rights_statement,ai_disclosure,ai_notes) VALUES ($1,$2,$3,$4,$5) RETURNING id', [id, g.id, b.rightsStatement, b.aiDisclosure, b.aiNotes])).rows[0]!;
      return dg.id;
    });
    res.status(201).json({ id: out });
  });

  r.patch('/dev/games/:id', async (req, res) => {
    const { u } = await requireDev(req);
    const g = await gameOf(parse(z.string().uuid(), req.params.id));
    await needRole(u.id, g.studio_id, 'developer');
    const b = parse(gameMeta.partial().extend({ aiDisclosure: z.enum(['none', 'assets', 'code', 'assets-and-code']).optional(), aiNotes: z.string().max(600).optional(), allowDistribution: z.boolean().optional() }), req.body);
    // MKT-006: letting partner sites offer the game is a studio decision (owner or admin).
    if (b.allowDistribution !== undefined) await needRole(u.id, g.studio_id, 'admin');
    await withTx(db, async (tx) => {
      if (b.allowDistribution !== undefined) {
        const was = (await tx.query<{ allow_distribution: boolean }>('SELECT allow_distribution FROM dev_games WHERE id=$1', [g.id])).rows[0]!.allow_distribution;
        await tx.query('UPDATE dev_games SET allow_distribution=$2 WHERE id=$1', [g.id, b.allowDistribution]);
        if (was && !b.allowDistribution) await emitPartnerEvent(tx, 'game.removed', g.game_id);
      }
      await tx.query(`UPDATE games SET title=COALESCE($2,title), short_description=COALESCE($3,short_description), description=COALESCE($4,description), how_to_play=COALESCE($5,how_to_play),
        orientation=COALESCE($6,orientation), devices=COALESCE($7,devices), inputs=COALESCE($8,inputs), session_minutes=COALESCE($9,session_minutes), difficulty=COALESCE($10,difficulty), age_rating=COALESCE($11,age_rating), tags=COALESCE($12,tags), updated_at=now() WHERE id=$1`,
        [g.game_id, b.title ?? null, b.shortDescription ?? null, b.description ?? null, b.howToPlay ?? null, b.orientation ?? null, b.devices ?? null, b.inputs ?? null, b.sessionMinutes ?? null, b.difficulty ?? null, b.ageRating ?? null, b.tags ?? null]);
      if (b.aiDisclosure || b.aiNotes !== undefined) await tx.query('UPDATE dev_games SET ai_disclosure=COALESCE($2,ai_disclosure), ai_notes=COALESCE($3,ai_notes) WHERE id=$1', [g.id, b.aiDisclosure ?? null, b.aiNotes ?? null]);
    });
    res.json({ ok: true });
  });

  /** Upload a build (DEV-003): the zip is checked before anything is stored; failed builds keep only the report. */
  r.post('/dev/games/:id/builds', rateLimit('dev-upload', 10, 60_000), express.raw({ type: ['application/zip', 'application/octet-stream'], limit: `${DEFAULT_DEV_RULES.maxZipMB + 1}mb` }), async (req, res) => {
    const { u } = await requireDev(req);
    const g = await gameOf(parse(z.string().uuid(), req.params.id));
    await needRole(u.id, g.studio_id, 'developer');
    const q = parse(z.object({ version: VERSION, notes: z.string().max(1000).default('') }), req.query);
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw badRequest('Send the build as a zip file (Content-Type: application/zip)');
    const rules = await devRules(db);
    const { report, files, sha256 } = checkBuild(new Uint8Array(req.body), rules);
    const out = await withTx(db, async (tx) => {
      if ((await tx.query('SELECT 1 FROM dev_builds WHERE dev_game_id=$1 AND version=$2', [g.id, q.version])).rowCount) throw conflict('That version already exists; use a new version number');
      const b = (await tx.query<{ id: string }>(`INSERT INTO dev_builds(dev_game_id,version,status,file_count,size_bytes,sha256,check_report,release_notes,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [g.id, q.version, report.ok ? 'ready' : 'failed_checks', report.files, report.bytes, sha256, report, q.notes, u.id])).rows[0]!;
      if (files) storeBuild(b.id, files);
      return b.id;
    });
    res.status(201).json({ id: out, status: report.ok ? 'ready' : 'failed_checks', report });
  });

  r.get('/dev/builds/:id', async (req, res) => {
    const { u } = await requireDev(req);
    const b = await buildOf(parse(z.string().uuid(), req.params.id));
    await needRole(u.id, b.studio_id, 'viewer');
    const appeal = (await db.query('SELECT status, message, decision_note FROM build_appeals WHERE build_id=$1', [b.id])).rows[0] ?? null;
    res.json({ id: b.id, version: b.version, status: b.status, checkReport: b.check_report, certReport: b.cert_report, releaseNotes: b.release_notes,
      rejection: b.status === 'rejected' ? { reasons: b.rejection_reasons.map((code: string) => ({ code, advice: REJECTION_REASONS[code] ?? '' })), notes: b.review_notes } : null, appeal });
  });

  /** Certification (DEV-013): the automated browser checks a build must pass before it can be submitted. */
  r.post('/dev/builds/:id/certify', rateLimit('dev-certify', 6, 60_000), async (req, res) => {
    const { u } = await requireDev(req);
    const b = await buildOf(parse(z.string().uuid(), req.params.id));
    await needRole(u.id, b.studio_id, 'developer');
    if (b.status === 'failed_checks') throw conflict('Fix the file checks first and upload a new version');
    const report = await certifyBuild(`${config.gamesOrigin}${buildEntry(b.id)}`, config.gamesOrigin);
    await db.query('UPDATE dev_builds SET cert_report=$2 WHERE id=$1', [b.id, report]);
    res.json(report);
  });

  /** Submit for human review. Needs passing checks and certification; resubmission rules apply (CMP-001). */
  r.post('/dev/builds/:id/submit', async (req, res) => {
    const { u } = await requireDev(req);
    const b = await buildOf(parse(z.string().uuid(), req.params.id));
    await needRole(u.id, b.studio_id, 'developer');
    if (b.status !== 'ready') throw conflict(`A ${b.status.replace('_', ' ')} build cannot be submitted`);
    if (!b.cert_report?.ok) throw conflict('Run certification and fix any failed checks first');
    const rules = await devRules(db);
    const last = (await db.query<{ reviewed_at: Date }>("SELECT reviewed_at FROM dev_builds WHERE dev_game_id=$1 AND status='rejected' ORDER BY reviewed_at DESC LIMIT 1", [b.dev_game_id])).rows[0];
    if (last && Date.now() - last.reviewed_at.getTime() < rules.resubmitCooldownHours * 3600_000) {
      const at = new Date(last.reviewed_at.getTime() + rules.resubmitCooldownHours * 3600_000);
      throw new ApiError(429, 'cooldown', `After a rejection you can submit again from ${at.toISOString().slice(0, 16).replace('T', ' ')} UTC. Use the time to work through the reviewer's notes.`);
    }
    const today = Number((await db.query<{ n: string }>("SELECT count(*) AS n FROM dev_builds b JOIN dev_games dg ON dg.id=b.dev_game_id WHERE dg.studio_id=$1 AND b.submitted_at >= date_trunc('day', now())", [b.studio_id])).rows[0]!.n);
    if (today >= rules.maxSubmissionsPerDay) throw new ApiError(429, 'rate_limited', `A studio can submit ${rules.maxSubmissionsPerDay} builds a day`);
    if ((await db.query("SELECT 1 FROM dev_builds WHERE dev_game_id=$1 AND status='in_review'", [b.dev_game_id])).rowCount) throw conflict('Another version of this game is already in review');
    await db.query("UPDATE dev_builds SET status='in_review', submitted_at=now() WHERE id=$1", [b.id]);
    res.json({ status: 'in_review' });
  });

  r.post('/dev/builds/:id/appeal', async (req, res) => {
    const { u } = await requireDev(req);
    const b = await buildOf(parse(z.string().uuid(), req.params.id));
    await needRole(u.id, b.studio_id, 'admin');
    const body = parse(z.object({ message: z.string().trim().min(20).max(2000) }), req.body);
    if (b.status !== 'rejected') throw conflict('Only rejected builds can be appealed');
    const ins = await db.query('INSERT INTO build_appeals(build_id,message) VALUES ($1,$2) ON CONFLICT DO NOTHING', [b.id, body.message]);
    if (!ins.rowCount) throw conflict('This build has already been appealed');
    res.status(201).json({ ok: true });
  });

  /** Preview (DEV-004): any studio member can play any stored build in the real portal player. */
  r.post('/dev/builds/:id/preview', async (req, res) => {
    const { u } = await requireDev(req);
    const b = await buildOf(parse(z.string().uuid(), req.params.id));
    await needRole(u.id, b.studio_id, 'viewer');
    if (b.status === 'failed_checks') throw conflict('This build failed its checks and was not stored');
    res.json({ token: previewToken(b.id, u.id), url: `/developers/preview/${b.id}` });
  });

  /* Private playtest keys (DEV-011) */
  r.post('/dev/builds/:id/keys', async (req, res) => {
    const { u } = await requireDev(req);
    const b = await buildOf(parse(z.string().uuid(), req.params.id));
    await needRole(u.id, b.studio_id, 'developer');
    const body = parse(z.object({ label: z.string().trim().min(2).max(60), days: z.number().int().min(1).max(30), maxUses: z.number().int().min(1).max(1000).optional() }), req.body);
    if (b.status === 'failed_checks') throw conflict('This build failed its checks and was not stored');
    const key = `pt_${randomBytes(18).toString('base64url')}`;
    const row = (await db.query<{ id: string; expires_at: Date }>("INSERT INTO dev_access_keys(build_id,key_hash,label,expires_at,max_uses,created_by) VALUES ($1,$2,$3,now() + make_interval(days => $4),$5,$6) RETURNING id, expires_at",
      [b.id, createHash('sha256').update(key).digest('hex'), body.label, body.days, body.maxUses ?? null, u.id])).rows[0]!;
    res.status(201).json({ id: row.id, key, link: `/playtest/${key}`, expiresAt: row.expires_at, note: 'Copy the link now: the key is not shown again.' });
  });
  r.get('/dev/builds/:id/keys', async (req, res) => {
    const { u } = await requireDev(req);
    const b = await buildOf(parse(z.string().uuid(), req.params.id));
    await needRole(u.id, b.studio_id, 'viewer');
    res.json({ items: (await db.query('SELECT id, label, expires_at, revoked_at, uses, max_uses, created_at FROM dev_access_keys WHERE build_id=$1 ORDER BY created_at DESC', [b.id])).rows });
  });
  r.delete('/dev/keys/:id', async (req, res) => {
    const { u } = await requireDev(req);
    const k = (await db.query('SELECT k.id, dg.studio_id FROM dev_access_keys k JOIN dev_builds b ON b.id=k.build_id JOIN dev_games dg ON dg.id=b.dev_game_id WHERE k.id=$1', [parse(z.string().uuid(), req.params.id)])).rows[0];
    if (!k) throw notFound('Key');
    await needRole(u.id, k.studio_id, 'developer');
    await db.query('UPDATE dev_access_keys SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL', [k.id]);
    res.status(204).end();
  });
  /** Redeem a playtest key: any signed-in visitor (guests too) gets a short preview of that one build. */
  r.post('/playtest/:key', rateLimit('playtest', 30, 60_000), async (req, res) => {
    const u = requireUser(req);
    const hash = createHash('sha256').update(String(req.params.key)).digest('hex');
    const k = (await db.query(`UPDATE dev_access_keys SET uses=uses+1 WHERE key_hash=$1 AND revoked_at IS NULL AND expires_at > now() AND (max_uses IS NULL OR uses < max_uses)
      RETURNING build_id`, [hash])).rows[0];
    if (!k) throw notFound('Playtest link (it may have expired or been switched off)');
    const g = (await db.query('SELECT g.title, b.version FROM dev_builds b JOIN dev_games dg ON dg.id=b.dev_game_id JOIN games g ON g.id=dg.game_id WHERE b.id=$1', [k.build_id])).rows[0];
    res.json({ buildId: k.build_id, title: g.title, version: g.version, token: previewToken(k.build_id, u.id, 120) });
  });
  /** What the preview page needs to frame the build. */
  r.get('/preview/:buildId', async (req, res) => {
    const u = requireUser(req);
    const id = readPreviewToken(String(req.query.t ?? ''), u.id);
    if (!id || id !== req.params.buildId) throw forbidden('This preview link is not valid for you or has expired');
    const b = await buildOf(id);
    const g = (await db.query('SELECT title, orientation, capabilities FROM games WHERE id=$1', [b.game_id])).rows[0];
    res.json({ buildId: b.id, slug: b.slug, title: g.title, version: b.version, status: b.status, orientation: g.orientation, capabilities: g.capabilities, entryUrl: `${config.gamesOrigin}${buildEntry(b.id)}`, gamesOrigin: config.gamesOrigin });
  });

  /* Staged launch and rollback (DEV-016, DEV-004) */
  r.post('/dev/games/:id/release', async (req, res) => {
    const { u } = await requireDev(req);
    const g = await gameOf(parse(z.string().uuid(), req.params.id));
    await needRole(u.id, g.studio_id, 'admin');
    const b = parse(z.object({ buildId: z.string().uuid(), percent: z.number().int().min(1).max(100) }), req.body);
    const build = await buildOf(b.buildId);
    if (build.dev_game_id !== g.id) throw notFound('Build');
    if (!['approved', 'live'].includes(build.status)) throw conflict('Only approved builds can be released');
    await withTx(db, async (tx) => {
      if (b.percent === 100 || !g.live_build_id) {
        // Full release (or the very first one, which can't be partial: there is nothing else to show).
        if (g.live_build_id && g.live_build_id !== build.id) await tx.query("UPDATE dev_builds SET status='approved' WHERE id=$1", [g.live_build_id]);
        await tx.query("UPDATE dev_builds SET status='live' WHERE id=$1", [build.id]);
        await tx.query('UPDATE dev_games SET previous_build_id=CASE WHEN live_build_id IS DISTINCT FROM $2 THEN live_build_id ELSE previous_build_id END, live_build_id=$2, rollout_build_id=NULL, rollout_percent=0 WHERE id=$1', [g.id, build.id]);
        await tx.query(`UPDATE games SET entry_path=$2, thumbnail_path=$3, size_kb=$4, status='published', updated_at=now() WHERE id=$1`, [g.game_id, buildEntry(build.id), thumbOf(build), Math.ceil(build.size_bytes / 1024)]);
        await tx.query('INSERT INTO game_updates(game_id,version,notes) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [g.game_id, build.version, build.release_notes || 'Updated']);
      } else {
        await tx.query('UPDATE dev_games SET rollout_build_id=$2, rollout_percent=$3 WHERE id=$1', [g.id, build.id, b.percent]);
      }
      await audit(tx, u.id, 'dev.release', `game:${g.slug}`, { build: build.id, version: build.version, percent: b.percent });
    });
    // Followers hear about the first release and every full update (GD-018).
    if (!g.live_build_id) await markReleased(db, g.game_id);
    else if (b.percent === 100 && g.live_build_id !== build.id) await notifyFollowers(db, g.game_id, 'update', `Version ${build.version}`);
    res.json({ ok: true, percent: g.live_build_id ? b.percent : 100 });
  });

  r.post('/dev/games/:id/rollback', async (req, res) => {
    const { u } = await requireDev(req);
    const g = await gameOf(parse(z.string().uuid(), req.params.id));
    await needRole(u.id, g.studio_id, 'admin');
    await withTx(db, async (tx) => {
      if (g.rollout_build_id) { await tx.query('UPDATE dev_games SET rollout_build_id=NULL, rollout_percent=0 WHERE id=$1', [g.id]); }
      else {
        if (!g.previous_build_id) throw conflict('There is no earlier version to go back to');
        const prev = await buildOf(g.previous_build_id);
        await tx.query("UPDATE dev_builds SET status='approved' WHERE id=$1", [g.live_build_id]);
        await tx.query("UPDATE dev_builds SET status='live' WHERE id=$1", [prev.id]);
        await tx.query('UPDATE dev_games SET live_build_id=$2, previous_build_id=$3 WHERE id=$1', [g.id, prev.id, g.live_build_id]);
        await tx.query('UPDATE games SET entry_path=$2, thumbnail_path=$3, updated_at=now() WHERE id=$1', [g.game_id, buildEntry(prev.id), thumbOf(prev)]);
      }
      await audit(tx, u.id, 'dev.rollback', `game:${g.slug}`, { from: g.rollout_build_id ?? g.live_build_id });
    });
    res.json({ ok: true });
  });

  /** Health of each build: loads and failures over the last 7 days (DEV-016 monitoring). */
  r.get('/dev/games/:id/health', async (req, res) => {
    const { u } = await requireDev(req);
    const g = await gameOf(parse(z.string().uuid(), req.params.id));
    await needRole(u.id, g.studio_id, 'viewer');
    const rows = await db.query(`SELECT b.id, b.version, coalesce(sum(l.ok),0)::int AS ok, coalesce(sum(l.failed),0)::int AS failed FROM dev_builds b
      LEFT JOIN build_loads l ON l.build_id=b.id AND l.day > current_date - 7 WHERE b.dev_game_id=$1 AND b.status IN ('live','approved') GROUP BY b.id ORDER BY b.created_at DESC`, [g.id]);
    res.json({ live: g.live_build_id, rollout: g.rollout_build_id ? { buildId: g.rollout_build_id, percent: g.rollout_percent } : null, builds: rows.rows });
  });

  /* ---------- Admin (ADM-012) ---------- */
  const staffAdmin = (req: Request) => requireRole(req, 'admin');

  r.get('/admin/developers', async (req, res) => {
    staffAdmin(req);
    res.json({ items: (await db.query(`SELECT d.user_id, d.slug, d.display_name, d.status, d.verified_at, d.featured_at, d.created_at, u.username,
        (SELECT count(*) FROM dev_games dg JOIN studio_members m ON m.studio_id=dg.studio_id WHERE m.user_id=d.user_id)::int AS games
      FROM developers d JOIN users u ON u.id=d.user_id ORDER BY d.created_at DESC LIMIT 200`)).rows });
  });

  r.post('/admin/developers/:slug/:action', async (req, res) => {
    const a = staffAdmin(req);
    const action = parse(z.enum(['verify', 'unverify', 'suspend', 'reinstate']), req.params.action);
    const b = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
    await withTx(db, async (tx) => {
      const d = (await tx.query('SELECT user_id FROM developers WHERE slug=$1', [req.params.slug])).rows[0];
      if (!d) throw notFound('Developer');
      if (action === 'verify') await tx.query('UPDATE developers SET verified_at=now(), verified_by=$2 WHERE user_id=$1', [d.user_id, a.id]);
      if (action === 'unverify') await tx.query('UPDATE developers SET verified_at=NULL, verified_by=NULL WHERE user_id=$1', [d.user_id]);
      if (action === 'suspend') await tx.query("UPDATE developers SET status='suspended', suspended_reason=$2 WHERE user_id=$1", [d.user_id, b.reason]);
      if (action === 'reinstate') await tx.query("UPDATE developers SET status='active', suspended_reason=NULL WHERE user_id=$1", [d.user_id]);
      await audit(tx, a.id, `developer.${action}`, `developer:${req.params.slug}`, { reason: b.reason });
    });
    res.json({ ok: true });
  });

  /** The review queue: builds waiting for a human, oldest first, with their automated results. */
  r.get('/admin/dev-builds', async (req, res) => {
    staffAdmin(req);
    const q = parse(z.object({ status: z.enum(['in_review', 'approved', 'rejected', 'live']).default('in_review') }), req.query);
    res.json({ reasons: REJECTION_REASONS, items: (await db.query(`SELECT b.id, b.version, b.status, b.submitted_at, b.check_report, b.cert_report, b.release_notes, b.rejection_reasons, b.review_notes,
        g.slug, g.title, s.name AS studio, dg.rights_statement, dg.ai_disclosure, dg.ai_notes, (SELECT status FROM build_appeals a WHERE a.build_id=b.id) AS appeal
      FROM dev_builds b JOIN dev_games dg ON dg.id=b.dev_game_id JOIN games g ON g.id=dg.game_id JOIN studios s ON s.id=dg.studio_id WHERE b.status=$1 ORDER BY b.submitted_at NULLS LAST LIMIT 100`, [q.status])).rows });
  });

  r.post('/admin/dev-builds/:id/review', async (req, res) => {
    const a = staffAdmin(req);
    const b = await buildOf(parse(z.string().uuid(), req.params.id));
    const body = parse(z.object({ decision: z.enum(['approve', 'reject']), reasons: z.array(z.enum(Object.keys(REJECTION_REASONS) as [string, ...string[]])).max(10).default([]),
      notes: z.string().max(2000).default(''), rightsConfirmed: z.boolean().default(false), contentSafe: z.boolean().default(false) }), req.body);
    if (b.status !== 'in_review') throw conflict('This build is not waiting for review');
    if (await roleIn(a.id, b.studio_id)) throw forbidden('You cannot review a game from your own studio');
    if (body.decision === 'approve' && (!body.rightsConfirmed || !body.contentSafe)) throw badRequest('Rights and content safety are pass/fail gates: confirm both to approve');
    if (body.decision === 'approve' && (!b.check_report?.ok || !b.cert_report?.ok)) throw conflict('Automated checks must pass before approval');
    if (body.decision === 'reject' && body.reasons.length === 0) throw badRequest('Pick at least one reason so the developer knows what to fix');
    if (body.decision === 'reject' && body.reasons.includes('other') && body.notes.trim().length < 10) throw badRequest('Explain "other" in the notes');
    await withTx(db, async (tx) => {
      await tx.query('UPDATE dev_builds SET status=$2, reviewed_by=$3, reviewed_at=now(), rejection_reasons=$4, review_notes=$5 WHERE id=$1', [b.id, body.decision === 'approve' ? 'approved' : 'rejected', a.id, body.decision === 'reject' ? body.reasons : [], body.notes]);
      if (body.decision === 'approve') {
        // The rights statement becomes the game's licence record, which publishing requires (LIC-002).
        const g = (await tx.query<{ licence_id: string | null; developer: string }>('SELECT licence_id, developer FROM games WHERE id=$1', [b.game_id])).rows[0]!;
        if (!g.licence_id) {
          const dg = (await tx.query<{ rights_statement: string }>('SELECT rights_statement FROM dev_games WHERE id=$1', [b.dev_game_id])).rows[0]!;
          const lic = (await tx.query<{ id: string }>("INSERT INTO licences(owner,source,commercial_use,redistribution,modification,ads_allowed,offline_cache,provenance,title) VALUES ($1,'developer',true,true,false,false,true,$2,$3) RETURNING id", [g.developer, dg.rights_statement, `Developer agreement: ${b.slug}`])).rows[0]!;
          await tx.query('UPDATE games SET licence_id=$2 WHERE id=$1', [b.game_id, lic.id]);
        }
      }
      await audit(tx, a.id, `dev.build.${body.decision}`, `build:${b.id}`, { reason: body.notes || body.reasons.join(', '), reasons: body.reasons });
      const members = await tx.query<{ user_id: string }>("SELECT user_id FROM studio_members WHERE studio_id=$1 AND role IN ('owner','admin','developer')", [b.studio_id]);
      for (const m of members.rows) await notify(tx, m.user_id, { kind: 'developer', title: body.decision === 'approve' ? `Version ${b.version} of ${b.slug} was approved` : `Version ${b.version} of ${b.slug} needs changes`, link: '/developers', dedupeKey: `review:${b.id}:${m.user_id}` });
    });
    res.json({ status: body.decision === 'approve' ? 'approved' : 'rejected' });
  });

  r.get('/admin/build-appeals', async (req, res) => {
    staffAdmin(req);
    res.json({ items: (await db.query(`SELECT a.id, a.message, a.status, a.created_at, b.id AS build_id, b.version, b.rejection_reasons, b.review_notes, g.slug FROM build_appeals a JOIN dev_builds b ON b.id=a.build_id
      JOIN dev_games dg ON dg.id=b.dev_game_id JOIN games g ON g.id=dg.game_id WHERE a.status='open' ORDER BY a.created_at`)).rows });
  });

  /** Appeals go to a different staff member from the original reviewer. */
  r.post('/admin/build-appeals/:id/decide', async (req, res) => {
    const a = staffAdmin(req);
    const body = parse(z.object({ decision: z.enum(['upheld', 'overturned']), note: z.string().trim().min(10).max(2000) }), req.body);
    await withTx(db, async (tx) => {
      const ap = (await tx.query('SELECT a.*, b.reviewed_by, b.dev_game_id FROM build_appeals a JOIN dev_builds b ON b.id=a.build_id WHERE a.id=$1 FOR UPDATE OF a', [parse(z.string().uuid(), req.params.id)])).rows[0];
      if (!ap) throw notFound('Appeal');
      if (ap.status !== 'open') throw conflict('Already decided');
      if (ap.reviewed_by === a.id) throw forbidden('Someone other than the original reviewer must decide the appeal');
      await tx.query('UPDATE build_appeals SET status=$2, decided_by=$3, decision_note=$4, decided_at=now() WHERE id=$1', [ap.id, body.decision, a.id, body.note]);
      if (body.decision === 'overturned') await tx.query("UPDATE dev_builds SET status='in_review', rejection_reasons='{}', review_notes=$2 WHERE id=$1", [ap.build_id, `Appeal accepted: ${body.note}`]);
      await audit(tx, a.id, `dev.appeal.${body.decision}`, `build:${ap.build_id}`, { reason: body.note });
    });
    res.json({ ok: true });
  });

  r.put('/admin/dev-rules', async (req, res) => {
    const a = staffAdmin(req);
    const b = parse(z.object({ maxZipMB: z.number().int().min(1).max(25), maxFiles: z.number().int().min(10).max(2000), maxUnpackedMB: z.number().int().min(1).max(200),
      resubmitCooldownHours: z.number().int().min(0).max(720), maxSubmissionsPerDay: z.number().int().min(1).max(50), reason: z.string().trim().min(3).max(300) }), req.body);
    const { reason, ...rules } = b;
    await withTx(db, async (tx) => {
      await tx.query("INSERT INTO settings(key,value) VALUES ('devRules',$1) ON CONFLICT (key) DO UPDATE SET value=$1", [rules]);
      await audit(tx, a.id, 'dev.rules', 'settings:devRules', { reason, after: rules });
    });
    res.json(rules);
  });

  /* ---------- Developer services (Phase 6 C) ---------- */

  /** Server API keys for the developer's own backend (DEV-006 analytics API, DEV-007 identity checks). */
  r.post('/dev/games/:id/api-keys', async (req, res) => {
    const { u } = await requireDev(req);
    const g = await gameOf(parse(z.string().uuid(), req.params.id));
    await needRole(u.id, g.studio_id, 'admin');
    const b = parse(z.object({ label: z.string().trim().min(2).max(60) }), req.body);
    if ((await db.query('SELECT count(*)::int AS n FROM dev_api_keys WHERE dev_game_id=$1 AND revoked_at IS NULL', [g.id])).rows[0].n >= 5) throw conflict('A game can have at most 5 active keys. Revoke one first.');
    const key = `dk_${randomBytes(24).toString('base64url')}`;
    const row = (await db.query('INSERT INTO dev_api_keys(dev_game_id,key_hash,label,created_by) VALUES ($1,$2,$3,$4) RETURNING id', [g.id, createHash('sha256').update(key).digest('hex'), b.label, u.id])).rows[0];
    await db.query("INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,'dev.api-key.create',$2,$3)", [u.id, g.slug, { label: b.label, reason: 'developer created a server key' }]);
    res.status(201).json({ id: row.id, key, note: 'Keep this key on your server only. Never put it in your game files. It is not shown again.' });
  });
  r.get('/dev/games/:id/api-keys', async (req, res) => {
    const { u } = await requireDev(req);
    const g = await gameOf(parse(z.string().uuid(), req.params.id));
    await needRole(u.id, g.studio_id, 'viewer');
    res.json({ items: (await db.query('SELECT id, label, created_at, last_used_at, revoked_at FROM dev_api_keys WHERE dev_game_id=$1 ORDER BY created_at DESC', [g.id])).rows });
  });
  r.delete('/dev/api-keys/:id', async (req, res) => {
    const { u } = await requireDev(req);
    const k = (await db.query('SELECT k.id, dg.studio_id, g.slug FROM dev_api_keys k JOIN dev_games dg ON dg.id=k.dev_game_id JOIN games g ON g.id=dg.game_id WHERE k.id=$1', [parse(z.string().uuid(), req.params.id)])).rows[0];
    if (!k) throw notFound('Key');
    await needRole(u.id, k.studio_id, 'admin');
    await db.query('UPDATE dev_api_keys SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL', [k.id]);
    await db.query("INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,'dev.api-key.revoke',$2,$3)", [u.id, k.slug, { key: k.id, reason: 'developer revoked a server key' }]);
    res.status(204).end();
  });

  r.get('/dev/games/:id/analytics', async (req, res) => {
    const { u } = await requireDev(req);
    const g = await gameOf(parse(z.string().uuid(), req.params.id));
    await needRole(u.id, g.studio_id, 'viewer');
    const q = parse(z.object({ days: z.coerce.number().int().min(1).max(90).default(30) }), req.query);
    res.json(await gameAnalytics(db, g.game_id, g.id, q.days));
  });
  r.get('/dev/games/:id/data-usage', async (req, res) => {
    const { u } = await requireDev(req);
    const g = await gameOf(parse(z.string().uuid(), req.params.id));
    await needRole(u.id, g.studio_id, 'viewer');
    const row = (await db.query("SELECT count(DISTINCT user_id)::int AS players, count(*)::int AS keys, coalesce(sum(bytes),0)::int AS bytes FROM game_data WHERE game_id=$1 AND scope='live'", [g.game_id])).rows[0];
    res.json({ ...row, limits: { maxKeys: DATA_LIMITS.maxKeys, maxValueBytes: DATA_LIMITS.maxValueBytes, maxTotalBytes: DATA_LIMITS.maxTotalBytes } });
  });

  /* Server-to-server API, authenticated with a game's server key (Authorization: Bearer dk_...). */
  const keyGame = async (req: Request) => {
    const raw = req.header('authorization')?.replace(/^Bearer\s+/, '') ?? '';
    if (!raw.startsWith('dk_')) throw new ApiError(401, 'unauthorized', 'Send your server key as Authorization: Bearer dk_...');
    const k = (await db.query(`UPDATE dev_api_keys k SET last_used_at=now() FROM dev_games dg JOIN games g ON g.id=dg.game_id
      WHERE k.key_hash=$1 AND k.revoked_at IS NULL AND dg.id=k.dev_game_id RETURNING dg.id AS dev_game_id, dg.game_id, g.slug`, [createHash('sha256').update(raw).digest('hex')])).rows[0];
    if (!k) throw new ApiError(401, 'unauthorized', 'Unknown or revoked server key');
    return k as { dev_game_id: string; game_id: string; slug: string };
  };
  r.post('/dev-api/identity/verify', rateLimit('dev-api', 600, 60_000), async (req, res) => {
    const k = await keyGame(req);
    const b = parse(z.object({ token: z.string().min(10).max(2000) }), req.body);
    const v = verifyIdentity(b.token, k.slug);
    if (!v.ok) { res.status(400).json({ valid: false, reason: v.reason }); return; }
    res.json({ valid: true, claims: v.claims });
  });
  r.get('/dev-api/analytics', rateLimit('dev-api', 600, 60_000), async (req, res) => {
    const k = await keyGame(req);
    const q = parse(z.object({ days: z.coerce.number().int().min(1).max(90).default(30) }), req.query);
    res.json(await gameAnalytics(db, k.game_id, k.dev_game_id, q.days));
  });

  return r;
}

/** Load telemetry for a developer build. A staged rollout whose new build keeps failing is stopped automatically. */
export async function recordBuildLoad(db: pg.Pool, buildId: string, ok: boolean) {
  await db.query(`INSERT INTO build_loads(build_id, ok, failed) SELECT id, $2, $3 FROM dev_builds WHERE id=$1 AND status IN ('live','approved')
    ON CONFLICT (build_id, day) DO UPDATE SET ok=build_loads.ok+EXCLUDED.ok, failed=build_loads.failed+EXCLUDED.failed`, [buildId, ok ? 1 : 0, ok ? 0 : 1]);
  if (ok) return;
  const s = (await db.query(`SELECT dg.id, sum(l.ok)::int AS ok, sum(l.failed)::int AS failed FROM dev_games dg JOIN build_loads l ON l.build_id=dg.rollout_build_id AND l.day > current_date - 2
    WHERE dg.rollout_build_id=$1 GROUP BY dg.id`, [buildId])).rows[0];
  if (s && s.ok + s.failed >= 20 && s.failed / (s.ok + s.failed) > 0.2) {
    await db.query('UPDATE dev_games SET rollout_build_id=NULL, rollout_percent=0 WHERE id=$1', [s.id]);
    await db.query("INSERT INTO audit_logs(actor_id,action,target,details) VALUES (NULL,'dev.rollout.auto-stop',$1,$2)", [`build:${buildId}`, { reason: `failed to load ${s.failed} of ${s.ok + s.failed} times`, ok: s.ok, failed: s.failed }]);
    const owners = await db.query<{ user_id: string }>("SELECT m.user_id FROM dev_games dg JOIN studio_members m ON m.studio_id=dg.studio_id WHERE dg.id=$1 AND m.role IN ('owner','admin')", [s.id]);
    for (const o of owners.rows) await notify(db, o.user_id, { kind: 'developer', title: 'A staged release was stopped because the new version kept failing to load', link: '/developers', dedupeKey: `autostop:${buildId}:${o.user_id}` });
  }
}

/** Removes a stored build's files (used when a build is retired by staff). */
export function deleteBuildFiles(buildId: string) { rmSync(join(BUILDS_DIR, buildId), { recursive: true, force: true }); }

/** Below this many players a number is hidden, so a developer can't single out a player (DEV-006). */
export const MIN_COHORT = 5;
/**
 * Developer analytics (DEV-006): plays, players, finishes, play time and load health per day.
 * Player counts under MIN_COHORT are shown as null. There is no revenue yet: revenue share is not switched on.
 */
export async function gameAnalytics(db: pg.Pool, gameId: string, devGameId: string, days: number) {
  const daysRows = (await db.query(`SELECT d::date AS day,
      (SELECT count(*) FROM game_sessions s WHERE s.game_id=$1 AND NOT s.preview AND s.started_at >= d AND s.started_at < d + interval '1 day')::int AS plays,
      (SELECT count(DISTINCT user_id) FROM game_sessions s WHERE s.game_id=$1 AND NOT s.preview AND s.started_at >= d AND s.started_at < d + interval '1 day')::int AS players,
      (SELECT count(*) FROM game_sessions s WHERE s.game_id=$1 AND NOT s.preview AND s.status='finished' AND s.started_at >= d AND s.started_at < d + interval '1 day')::int AS finished,
      (SELECT coalesce(round(avg(duration_ms))::int, 0) FROM game_sessions s WHERE s.game_id=$1 AND NOT s.preview AND s.status='finished' AND s.started_at >= d AND s.started_at < d + interval '1 day') AS avg_ms,
      (SELECT coalesce(sum(l.ok),0) FROM build_loads l JOIN dev_builds b ON b.id=l.build_id WHERE b.dev_game_id=$2 AND l.day=d::date)::int AS loads_ok,
      (SELECT coalesce(sum(l.failed),0) FROM build_loads l JOIN dev_builds b ON b.id=l.build_id WHERE b.dev_game_id=$2 AND l.day=d::date)::int AS loads_failed
    FROM generate_series(current_date - ($3::int - 1), current_date, interval '1 day') AS d ORDER BY d`, [gameId, devGameId, days])).rows;
  const total = (await db.query(`SELECT count(*)::int AS plays, count(DISTINCT user_id)::int AS players, count(*) FILTER (WHERE status='finished')::int AS finished
    FROM game_sessions WHERE game_id=$1 AND NOT preview AND started_at > now() - make_interval(days => $2)`, [gameId, days])).rows[0];
  const hide = (n: number) => (n > 0 && n < MIN_COHORT ? null : n);
  return {
    days, minCohort: MIN_COHORT,
    totals: { plays: total.plays, players: hide(total.players), finishRate: total.plays ? Math.round((total.finished / total.plays) * 100) : null },
    daily: daysRows.map((d) => ({ day: d.day, plays: d.plays, players: hide(d.players), finished: d.finished, avgSeconds: Math.round(d.avg_ms / 1000), loadsOk: d.loads_ok, loadsFailed: d.loads_failed })),
    revenue: { enabled: false, note: 'Revenue share is not switched on yet, so there is no revenue to report.' },
  };
}
