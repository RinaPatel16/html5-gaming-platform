import { Router, raw, type Request } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { requirePlayer, requireRole } from '../auth';
import { config } from '../config';
import { withTx } from '../db';
import { badRequest, conflict, forbidden, notFound, parse, rateLimit } from '../http';
import { notify } from '../services/engagement';
import { cleanMedia, MEDIA_LIMITS } from '../services/media';
import { isUnder16, screenText } from '../services/moderation';
import { displayName } from './play';
import { emitPartnerEvent } from '../services/partners';

const uuid = z.string().uuid();
const reason = z.string().trim().min(2).max(300);
const SLUG = z.string().regex(/^[a-z0-9-]{3,40}$/, 'Use 3 to 40 lowercase letters, numbers or dashes');
export const GROUP_LIMITS = { team: { members: 20, perPlayer: 1 }, club: { members: 500, perPlayer: 5 } } as const;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from(randomBytes(8), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
type Db = pg.Pool | pg.PoolClient;

/** Tell followers of a game (and of its developer, for a new game) about a release or update (GD-018, DIS-039). */
export async function notifyFollowers(db: Db, gameId: string, what: 'update' | 'release', detail = '') {
  const g = (await db.query<{ slug: string; title: string; developer: string }>('SELECT slug, title, developer FROM games WHERE id=$1', [gameId])).rows[0];
  if (!g) return 0;
  const ids = (await db.query<{ user_id: string }>(
    what === 'update'
      ? "SELECT user_id FROM follows WHERE kind='game' AND target=$1"
      : "SELECT user_id FROM follows WHERE (kind='game' AND target=$1) OR (kind='developer' AND target=$2) UNION SELECT user_id FROM wishlists WHERE upcoming_slug=$1",
    what === 'update' ? [g.slug] : [g.slug, g.developer])).rows;
  for (const { user_id } of ids) {
    await notify(db, user_id, what === 'update'
      ? { kind: 'follow', title: `${g.title} was updated`, body: detail, link: `/game/${g.slug}`, dedupeKey: `follow-update:${g.slug}:${detail.slice(0, 40)}:${user_id}` }
      : { kind: 'follow', title: `${g.title} is out now`, body: `New from ${g.developer}.`, link: `/game/${g.slug}`, dedupeKey: `follow-release:${g.slug}:${user_id}` });
  }
  return ids.length;
}

/** A game came out: close its "upcoming" entry and tell wishlisters and developer followers (DIS-039, GD-018). */
export async function markReleased(db: Db, gameId: string) {
  const g = (await db.query<{ slug: string }>('SELECT slug FROM games WHERE id=$1', [gameId])).rows[0];
  if (!g) return 0;
  await db.query("UPDATE upcoming_games SET status='released', game_id=$2, released_at=now() WHERE slug=$1 AND status='announced'", [g.slug, gameId]);
  await emitPartnerEvent(db, 'game.added', gameId); // MKT-009
  return notifyFollowers(db, gameId, 'release');
}

/**
 * Teams and clubs (SOC-006, SOC-007, INN-014), follows (GD-018), upcoming games and wishlists (DIS-039), and shared
 * screenshots and clips (SOC-016, SOC-017).
 */
export function groupRoutes(db: pg.Pool) {
  const r = Router();
  const staff = (req: Request) => requireRole(req, 'admin', 'editor');
  const audit = (tx: pg.PoolClient, actor: string, action: string, target: string, details: object) =>
    tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)', [actor, action, target, details]);

  type G = { id: string; kind: 'team' | 'club'; slug: string; name: string; description: string; game_id: string | null; owner_id: string; join_policy: string; invite_code: string; status: string; created_at: Date };
  const roleOf = async (gid: string, uid?: string) => uid ? (await db.query<{ role: string }>('SELECT role FROM group_members WHERE group_id=$1 AND user_id=$2', [gid, uid])).rows[0]?.role ?? null : null;
  const getGroup = async (slug: string) => (await db.query<G>("SELECT * FROM groups WHERE slug=$1 AND status <> 'removed'", [slug])).rows[0];

  /* ---------- Teams and clubs ---------- */

  r.get('/groups', rateLimit('groups', 120, 60_000), async (req, res) => {
    const q = parse(z.object({ kind: z.enum(['team', 'club']).optional(), q: z.string().trim().max(60).optional(), game: z.string().regex(/^[a-z0-9-]{2,60}$/).optional() }), req.query);
    const out = await db.query(`SELECT g.slug, g.kind, g.name, g.description, g.join_policy, gm.slug AS game_slug, gm.title AS game_title, (SELECT count(*)::int FROM group_members m WHERE m.group_id=g.id) AS members
      FROM groups g LEFT JOIN games gm ON gm.id=g.game_id
      WHERE g.status='active' AND ($1::text IS NULL OR g.kind=$1) AND ($2::text IS NULL OR g.name ILIKE '%' || $2 || '%') AND ($3::text IS NULL OR gm.slug=$3)
        AND (g.kind='club' OR g.join_policy='open')
      ORDER BY members DESC, g.created_at DESC LIMIT 50`, [q.kind ?? null, q.q ?? null, q.game ?? null]);
    const mine = req.user ? (await db.query(`SELECT g.slug, g.kind, g.name, m.role FROM group_members m JOIN groups g ON g.id=m.group_id WHERE m.user_id=$1 AND g.status <> 'removed' ORDER BY g.kind DESC, g.name`, [req.user.id])).rows : [];
    res.json({ groups: out.rows.map((g) => ({ slug: g.slug, kind: g.kind, name: g.name, description: g.description, joinPolicy: g.join_policy, members: g.members, game: g.game_slug ? { slug: g.game_slug, title: g.game_title } : null })), mine });
  });

  r.post('/groups', rateLimit('group-create', 5, 60 * 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const b = parse(z.object({ kind: z.enum(['team', 'club']), slug: SLUG, name: z.string().trim().min(3).max(40), description: z.string().trim().max(500).default(''), game: z.string().regex(/^[a-z0-9-]{2,60}$/).nullable().default(null), joinPolicy: z.enum(['open', 'code']).default('code') }), req.body);
    const u16 = await isUnder16(db, u.id);
    // Under-16s can make a team or club, but only an invite-code one, so strangers can't wander in (SOC-021).
    if (u16 && b.joinPolicy === 'open') throw badRequest('Groups made by players under 16 are invite-code only');
    if (b.kind === 'team' && b.joinPolicy === 'open') throw badRequest('Teams are invite-code only');
    const s = screenText(`${b.name}\n${b.description}`, { under16: false });
    if (s.hold) throw badRequest(`Please change the name or description (${s.reasons.join(', ')})`);
    let gameId: string | null = null;
    if (b.game) { gameId = (await db.query("SELECT id FROM games WHERE slug=$1 AND status='published'", [b.game])).rows[0]?.id ?? null; if (!gameId) throw badRequest('Unknown game'); }
    const out = await withTx(db, async (tx) => {
      const n = (await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM group_members m JOIN groups g ON g.id=m.group_id WHERE m.user_id=$1 AND g.kind=$2 AND g.status <> 'removed'", [u.id, b.kind])).rows[0]!.n;
      if (n >= GROUP_LIMITS[b.kind].perPlayer) throw conflict(b.kind === 'team' ? 'You are already in a team. Leave it first.' : `You can be in up to ${GROUP_LIMITS.club.perPlayer} clubs`);
      const g = await tx.query<{ id: string; invite_code: string }>('INSERT INTO groups(kind,slug,name,description,game_id,owner_id,join_policy,invite_code) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (slug) DO NOTHING RETURNING id, invite_code',
        [b.kind, b.slug, b.name, b.description, gameId, u.id, b.joinPolicy, newCode()]);
      if (!g.rowCount) throw conflict('That address is taken');
      await tx.query("INSERT INTO group_members(group_id,user_id,role) VALUES ($1,$2,'owner')", [g.rows[0]!.id, u.id]);
      return g.rows[0]!;
    });
    res.status(201).json({ slug: b.slug, inviteCode: out.invite_code });
  });

  r.get('/groups/:slug', rateLimit('groups', 240, 60_000), async (req, res) => {
    const g = await getGroup(req.params.slug!);
    if (!g) throw notFound('Group');
    const role = await roleOf(g.id, req.user?.id);
    // Invite-code groups are private: outsiders see only the name.
    const members = role || g.join_policy === 'open'
      ? (await db.query(`SELECT m.role, m.joined_at, u.id, u.username, u.display_name, u.kind, u.show_on_leaderboards FROM group_members m JOIN users u ON u.id=m.user_id WHERE m.group_id=$1 AND u.deleted_at IS NULL ORDER BY array_position(ARRAY['owner','officer','member'], m.role), m.joined_at`, [g.id])).rows
      : null;
    const game = g.game_id ? (await db.query('SELECT slug, title FROM games WHERE id=$1', [g.game_id])).rows[0] : null;
    res.json({
      id: g.id, slug: g.slug, kind: g.kind, name: g.name, description: role || g.join_policy === 'open' ? g.description : '', joinPolicy: g.join_policy, game, myRole: role,
      inviteCode: role === 'owner' || role === 'officer' ? g.invite_code : undefined,
      members: members?.map((m) => ({ id: m.id, name: displayName({ ...m, show_on_leaderboards: true }), role: m.role, joinedAt: m.joined_at, isMe: m.id === req.user?.id })) ?? null,
      memberCount: (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM group_members WHERE group_id=$1', [g.id])).rows[0]!.n,
      limits: GROUP_LIMITS[g.kind],
    });
  });

  r.post('/groups/join', rateLimit('group-join', 20, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const b = parse(z.union([z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z2-9]{8}$/) }), z.object({ slug: SLUG })]), req.body);
    const out = await withTx(db, async (tx) => {
      const g = (await tx.query<G>(`SELECT * FROM groups WHERE status='active' AND ${'code' in b ? 'invite_code=$1' : 'slug=$1'} FOR UPDATE`, ['code' in b ? b.code : b.slug])).rows[0];
      if (!g) throw notFound('Group');
      if ('slug' in b && g.join_policy !== 'open') throw forbidden('This group needs an invite code');
      if ('slug' in b && (await isUnder16(tx, u.id))) throw forbidden('Players under 16 join groups with an invite code from someone they know');
      if (await roleOf(g.id, u.id)) return g;
      const blocked = await tx.query('SELECT 1 FROM group_members m JOIN blocks b ON (b.blocker_id=m.user_id AND b.blocked_id=$2) OR (b.blocker_id=$2 AND b.blocked_id=m.user_id) WHERE m.group_id=$1 AND m.role=\'owner\'', [g.id, u.id]);
      if (blocked.rowCount) throw notFound('Group');
      const mine = (await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM group_members m JOIN groups x ON x.id=m.group_id WHERE m.user_id=$1 AND x.kind=$2 AND x.status <> 'removed'", [u.id, g.kind])).rows[0]!.n;
      if (mine >= GROUP_LIMITS[g.kind].perPlayer) throw conflict(g.kind === 'team' ? 'You are already in a team. Leave it first.' : `You can be in up to ${GROUP_LIMITS.club.perPlayer} clubs`);
      const n = (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM group_members WHERE group_id=$1', [g.id])).rows[0]!.n;
      if (n >= GROUP_LIMITS[g.kind].members) throw conflict('This group is full');
      await tx.query("INSERT INTO group_members(group_id,user_id,role) VALUES ($1,$2,'member')", [g.id, u.id]);
      await notify(tx, g.owner_id, { kind: 'group', title: `Someone joined ${g.name}`, link: `/groups/${g.slug}`, dedupeKey: `group-join:${g.id}:${u.id}` });
      return g;
    });
    res.json({ slug: out.slug, kind: out.kind });
  });

  r.post('/groups/:slug/leave', async (req, res) => {
    const u = requirePlayer(req);
    await withTx(db, async (tx) => {
      const g = (await tx.query<G>("SELECT * FROM groups WHERE slug=$1 AND status <> 'removed' FOR UPDATE", [req.params.slug])).rows[0];
      if (!g) throw notFound('Group');
      const role = (await tx.query<{ role: string }>('SELECT role FROM group_members WHERE group_id=$1 AND user_id=$2', [g.id, u.id])).rows[0]?.role;
      if (!role) throw notFound('Membership');
      const others = (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM group_members WHERE group_id=$1 AND user_id <> $2', [g.id, u.id])).rows[0]!.n;
      if (role === 'owner' && others > 0) throw conflict('Hand the group to another member before you leave');
      await tx.query('DELETE FROM group_members WHERE group_id=$1 AND user_id=$2', [g.id, u.id]);
      if (role === 'owner') await tx.query("UPDATE groups SET status='removed' WHERE id=$1", [g.id]); // last one out closes it
    });
    res.status(204).end();
  });

  /** Owner/officer tools: roles, removing members, new invite code, hand over, rename. */
  r.post('/groups/:slug/members/:userId', async (req, res) => {
    const u = requirePlayer(req);
    const target = parse(uuid, req.params.userId);
    const b = parse(z.object({ action: z.enum(['promote', 'demote', 'remove', 'transfer']) }), req.body);
    await withTx(db, async (tx) => {
      const g = (await tx.query<G>("SELECT * FROM groups WHERE slug=$1 AND status='active' FOR UPDATE", [req.params.slug])).rows[0];
      if (!g) throw notFound('Group');
      const mine = (await tx.query<{ role: string }>('SELECT role FROM group_members WHERE group_id=$1 AND user_id=$2', [g.id, u.id])).rows[0]?.role;
      const theirs = (await tx.query<{ role: string }>('SELECT role FROM group_members WHERE group_id=$1 AND user_id=$2', [g.id, target])).rows[0]?.role;
      if (!mine || !theirs || target === u.id) throw notFound('Member');
      const rank = { owner: 3, officer: 2, member: 1 } as Record<string, number>;
      if (b.action === 'remove') {
        if (rank[mine]! < 2 || rank[theirs]! >= rank[mine]!) throw forbidden('Only owners and officers can remove members below them');
        await tx.query('DELETE FROM group_members WHERE group_id=$1 AND user_id=$2', [g.id, target]);
        return;
      }
      if (mine !== 'owner') throw forbidden('Only the owner can change roles');
      if (b.action === 'promote') await tx.query("UPDATE group_members SET role='officer' WHERE group_id=$1 AND user_id=$2", [g.id, target]);
      if (b.action === 'demote') await tx.query("UPDATE group_members SET role='member' WHERE group_id=$1 AND user_id=$2", [g.id, target]);
      if (b.action === 'transfer') {
        await tx.query("UPDATE group_members SET role='owner' WHERE group_id=$1 AND user_id=$2", [g.id, target]);
        await tx.query("UPDATE group_members SET role='officer' WHERE group_id=$1 AND user_id=$2", [g.id, u.id]);
        await tx.query('UPDATE groups SET owner_id=$2 WHERE id=$1', [g.id, target]);
      }
    });
    res.json({ ok: true });
  });

  r.post('/groups/:slug/code', rateLimit('group-code', 10, 60 * 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const g = await getGroup(req.params.slug!);
    if (!g) throw notFound('Group');
    const role = await roleOf(g.id, u.id);
    if (role !== 'owner' && role !== 'officer') throw forbidden('Only owners and officers can change the code');
    const code = newCode();
    await db.query('UPDATE groups SET invite_code=$2 WHERE id=$1', [g.id, code]);
    res.json({ inviteCode: code });
  });

  /** SCR-007 team board: members' best confirmed ranked score this week on one game; plus a team ranking for that game. */
  r.get('/groups/:slug/board', rateLimit('groups', 240, 60_000), async (req, res) => {
    const q = parse(z.object({ game: z.string().regex(/^[a-z0-9-]{2,60}$/) }), req.query);
    const g = await getGroup(req.params.slug!);
    if (!g) throw notFound('Group');
    if (g.join_policy !== 'open' && !(await roleOf(g.id, req.user?.id))) throw notFound('Group');
    const game = (await db.query("SELECT id, verification, default_variant FROM games WHERE slug=$1 AND status='published'", [q.game])).rows[0];
    if (!game) throw notFound('Game');
    const integrity = game.verification === 'replay' ? ['verified', 'reviewed'] : ['verified', 'plausible', 'reviewed'];
    const out = await db.query(`SELECT * FROM (SELECT DISTINCT ON (s.user_id) s.user_id, s.score, s.finished_at, u.username, u.display_name, u.kind, u.id, u.show_on_leaderboards
        FROM game_sessions s JOIN users u ON u.id=s.user_id JOIN group_members m ON m.user_id=s.user_id AND m.group_id=$1
        WHERE s.game_id=$2 AND s.variant=$3 AND s.mode='ranked' AND s.status='finished' AND NOT s.assisted AND s.integrity = ANY($4) AND s.finished_at > date_trunc('week', now()) AND u.deleted_at IS NULL
        ORDER BY s.user_id, s.score DESC, s.finished_at ASC) b ORDER BY score DESC, finished_at ASC`, [g.id, game.id, game.default_variant, integrity]);
    const entries = out.rows.map((x, i) => ({ rank: i + 1, name: displayName({ ...x, show_on_leaderboards: true }), score: x.score as number, isMe: x.user_id === req.user?.id }));
    res.json({ entries, teamScore: entries.slice(0, 5).reduce((a, e) => a + e.score, 0), rules: 'Best confirmed ranked score this week from each member, without hints. The team score adds up the top five.' });
  });

  r.get('/teams/rankings', rateLimit('groups', 120, 60_000), async (req, res) => {
    const q = parse(z.object({ game: z.string().regex(/^[a-z0-9-]{2,60}$/) }), req.query);
    const game = (await db.query("SELECT id, verification, default_variant FROM games WHERE slug=$1 AND status='published'", [q.game])).rows[0];
    if (!game) throw notFound('Game');
    const integrity = game.verification === 'replay' ? ['verified', 'reviewed'] : ['verified', 'plausible', 'reviewed'];
    const out = await db.query(`WITH best AS (SELECT DISTINCT ON (s.user_id) s.user_id, s.score FROM game_sessions s
        WHERE s.game_id=$1 AND s.variant=$2 AND s.mode='ranked' AND s.status='finished' AND NOT s.assisted AND s.integrity = ANY($3) AND s.finished_at > date_trunc('week', now())
        ORDER BY s.user_id, s.score DESC)
      , tm AS (SELECT g.slug, g.name, b.score, row_number() OVER (PARTITION BY g.id ORDER BY b.score DESC) AS k FROM groups g JOIN group_members m ON m.group_id=g.id JOIN best b ON b.user_id=m.user_id WHERE g.kind='team' AND g.status='active')
      SELECT slug, name, sum(score)::int AS score, count(*)::int AS counted FROM tm WHERE k <= 5 GROUP BY slug, name ORDER BY score DESC LIMIT 50`, [game.id, game.default_variant, integrity]);
    res.json({ entries: out.rows.map((x, i) => ({ rank: i + 1, slug: x.slug, name: x.name, score: x.score, counted: x.counted })), rules: 'Each team adds up its top five members\u2019 best confirmed ranked scores this week.' });
  });

  /* ---------- Follows (GD-018) ---------- */

  r.get('/me/follows', async (req, res) => {
    const u = requirePlayer(req);
    const rows = (await db.query('SELECT kind, target, created_at FROM follows WHERE user_id=$1 ORDER BY created_at DESC', [u.id])).rows;
    const wish = (await db.query('SELECT w.upcoming_slug, ug.title, ug.status, ug.expected FROM wishlists w JOIN upcoming_games ug ON ug.slug=w.upcoming_slug WHERE w.user_id=$1', [u.id])).rows;
    res.json({ follows: rows.map((f) => ({ kind: f.kind, target: f.target, since: f.created_at })), wishlist: wish.map((w) => ({ slug: w.upcoming_slug, title: w.title, status: w.status, expected: w.expected })) });
  });

  r.put('/follows', rateLimit('follow', 60, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const b = parse(z.object({ kind: z.enum(['game', 'developer']), target: z.string().trim().min(2).max(80), follow: z.boolean() }), req.body);
    if (b.kind === 'game' && !(await db.query("SELECT 1 FROM games WHERE slug=$1 AND status='published'", [b.target])).rowCount) throw notFound('Game');
    if (b.kind === 'developer' && !(await db.query("SELECT 1 FROM games WHERE developer=$1 AND status='published'", [b.target])).rowCount) throw notFound('Developer');
    if (b.follow) await db.query('INSERT INTO follows(user_id,kind,target) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [u.id, b.kind, b.target]);
    else await db.query('DELETE FROM follows WHERE user_id=$1 AND kind=$2 AND target=$3', [u.id, b.kind, b.target]);
    res.json({ following: b.follow });
  });

  /* ---------- Upcoming games and wishlists (DIS-039) ---------- */

  r.get('/upcoming', rateLimit('upcoming', 120, 60_000), async (req, res) => {
    const out = await db.query(`SELECT ug.*, g.slug AS game_slug, (SELECT count(*)::int FROM wishlists w WHERE w.upcoming_slug=ug.slug) AS wishes,
        EXISTS (SELECT 1 FROM wishlists w WHERE w.upcoming_slug=ug.slug AND w.user_id=$1) AS wished
      FROM upcoming_games ug LEFT JOIN games g ON g.id=ug.game_id WHERE ug.status <> 'cancelled' AND (ug.status='announced' OR ug.released_at > now() - interval '30 days') ORDER BY ug.status, ug.created_at`, [req.user?.id ?? null]);
    res.json({ items: out.rows.map((x) => ({ slug: x.slug, title: x.title, description: x.description, developer: x.developer, expected: x.expected, status: x.status, gameSlug: x.game_slug, wished: x.wished })) });
  });

  r.put('/wishlist/:slug', rateLimit('wishlist', 60, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const b = parse(z.object({ wish: z.boolean() }), req.body);
    const ug = (await db.query("SELECT status FROM upcoming_games WHERE slug=$1", [req.params.slug])).rows[0];
    if (!ug || ug.status !== 'announced') throw notFound('Upcoming game');
    if (b.wish) await db.query('INSERT INTO wishlists(user_id,upcoming_slug) VALUES ($1,$2) ON CONFLICT DO NOTHING', [u.id, req.params.slug]);
    else await db.query('DELETE FROM wishlists WHERE user_id=$1 AND upcoming_slug=$2', [u.id, req.params.slug]);
    res.json({ wished: b.wish });
  });

  r.post('/admin/upcoming', async (req, res) => {
    const actor = requireRole(req, 'admin');
    const b = parse(z.object({ slug: z.string().regex(/^[a-z0-9-]{2,60}$/), title: z.string().trim().min(2).max(80), description: z.string().trim().min(10).max(1000), developer: z.string().trim().min(2).max(80).default('H5 Platform Studio'), expected: z.string().trim().min(2).max(40), reason }), req.body);
    await withTx(db, async (tx) => {
      const ins = await tx.query('INSERT INTO upcoming_games(slug,title,description,developer,expected) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (slug) DO NOTHING', [b.slug, b.title, b.description, b.developer, b.expected]);
      if (!ins.rowCount) throw conflict('Already announced');
      await audit(tx, actor.id, 'upcoming.create', `upcoming:${b.slug}`, { reason: b.reason });
    });
    res.status(201).json({ slug: b.slug });
  });

  /* ---------- Shared screenshots and clips (SOC-016, SOC-017) ---------- */

  const mediaView = (m: Record<string, unknown>, viewer?: string) => ({
    id: m.id, kind: m.kind, mime: m.mime, caption: m.caption, credit: m.credit, status: m.status, createdAt: m.created_at,
    url: `/api/v1/media/${m.id}/file`, author: m.username !== undefined ? displayName({ username: m.username as string | null, display_name: m.display_name as string | null, kind: m.ukind as string, id: m.user_id as string, show_on_leaderboards: true }) : undefined,
    game: m.game_slug ? { slug: m.game_slug, title: m.game_title } : undefined, mine: m.user_id === viewer, reviewNote: m.user_id === viewer ? m.review_note : undefined,
  });

  r.post('/media', rateLimit('media-upload', 10, 60 * 60_000), raw({ type: ['image/png', 'image/jpeg', 'video/mp4', 'video/webm', 'application/octet-stream'], limit: MEDIA_LIMITS.video + 1024 }), async (req, res) => {
    const u = requirePlayer(req);
    const q = parse(z.object({ game: z.string().regex(/^[a-z0-9-]{2,60}$/), caption: z.string().trim().max(200).default(''), credit: z.string().trim().max(80).default(''), consent: z.literal('yes') }), req.query);
    if (await isUnder16(db, u.id)) throw forbidden('Sharing pictures and clips is for players 16 and over');
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw badRequest('Choose a picture or clip to share');
    const s = screenText(`${q.caption}\n${q.credit}`, { under16: false });
    if (s.hold) throw badRequest(`Please change the caption (${s.reasons.join(', ')})`);
    const game = (await db.query("SELECT id FROM games WHERE slug=$1 AND status='published'", [q.game])).rows[0];
    if (!game) throw notFound('Game');
    const c = cleanMedia(req.body);
    if ('error' in c) throw badRequest(c.error);
    const pending = (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM media_shares WHERE user_id=$1 AND status='pending'", [u.id])).rows[0]!.n;
    if (pending >= 10) throw conflict('You have 10 shares waiting for a moderator. Please wait for those first.');
    const sha = createHash('sha256').update(c.data).digest('hex');
    const row = (await db.query<{ id: string }>(`INSERT INTO media_shares(user_id,game_id,kind,mime,bytes,sha256,caption,credit,consent_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now()) RETURNING id`,
      [u.id, game.id, c.kind, c.mime, c.data.length, sha, q.caption, q.credit])).rows[0]!;
    await mkdir(config.mediaDir, { recursive: true });
    await writeFile(join(config.mediaDir, row.id), c.data, { mode: 0o600 });
    res.status(201).json({ id: row.id, status: 'pending', note: 'Thanks! A moderator checks every picture and clip before anyone else can see it.' });
  });

  r.get('/media/:id/file', rateLimit('media-file', 600, 60_000), async (req, res) => {
    const id = parse(uuid, req.params.id);
    const m = (await db.query('SELECT user_id, mime, status, sha256 FROM media_shares WHERE id=$1', [id])).rows[0];
    const isStaff = req.user?.role === 'admin' || req.user?.role === 'editor';
    if (!m || m.status === 'removed' || (m.status !== 'approved' && m.user_id !== req.user?.id && !isStaff)) throw notFound('Media');
    const data = await readFile(join(config.mediaDir, id)).catch(() => null);
    if (!data) throw notFound('Media');
    res.setHeader('Content-Type', m.mime);
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', m.status === 'approved' ? 'public, max-age=86400' : 'private, no-store');
    res.setHeader('ETag', `"${m.sha256}"`);
    res.send(data);
  });

  r.get('/games/:slug/media', rateLimit('media', 240, 60_000), async (req, res) => {
    const g = (await db.query("SELECT id FROM games WHERE slug=$1 AND status='published'", [req.params.slug])).rows[0];
    if (!g) throw notFound('Game');
    const v = req.user?.id ?? null;
    const out = await db.query(`SELECT m.*, u.username, u.display_name, u.kind AS ukind FROM media_shares m JOIN users u ON u.id=m.user_id
      WHERE m.game_id=$1 AND (m.status='approved' OR (m.user_id=$2 AND m.status IN ('pending','rejected'))) AND u.deleted_at IS NULL
        AND ($2::uuid IS NULL OR NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id=$2 AND b.blocked_id=m.user_id) OR (b.blocker_id=m.user_id AND b.blocked_id=$2)))
      ORDER BY m.created_at DESC LIMIT 30`, [g.id, v]);
    res.json({ items: out.rows.map((m) => mediaView(m, v ?? undefined)) });
  });

  r.delete('/media/:id', async (req, res) => {
    const u = requirePlayer(req);
    const id = parse(uuid, req.params.id);
    const up = await db.query("UPDATE media_shares SET status='removed' WHERE id=$1 AND user_id=$2 AND status <> 'removed'", [id, u.id]);
    if (!up.rowCount) throw notFound('Media');
    await unlink(join(config.mediaDir, id)).catch(() => undefined);
    res.status(204).end();
  });

  r.get('/admin/media', async (req, res) => {
    staff(req);
    const out = await db.query(`SELECT m.*, u.username, u.display_name, u.kind AS ukind, g.slug AS game_slug, g.title AS game_title,
        (SELECT count(*)::int FROM content_reports c WHERE c.kind='media' AND c.target_id=m.id AND c.status='open') AS reports
      FROM media_shares m JOIN users u ON u.id=m.user_id JOIN games g ON g.id=m.game_id
      WHERE m.status='pending' OR EXISTS (SELECT 1 FROM content_reports c WHERE c.kind='media' AND c.target_id=m.id AND c.status='open') ORDER BY m.created_at LIMIT 100`);
    res.json({ items: out.rows.map((m) => ({ ...mediaView(m), reports: m.reports, bytes: m.bytes })) });
  });

  r.post('/admin/media/:id', async (req, res) => {
    const actor = staff(req);
    const id = parse(uuid, req.params.id);
    const b = parse(z.object({ action: z.enum(['approve', 'reject', 'remove']), note: z.string().trim().max(300).default(''), reason }), req.body);
    await withTx(db, async (tx) => {
      const m = (await tx.query('SELECT user_id, status FROM media_shares WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!m) throw notFound('Media');
      const status = b.action === 'approve' ? 'approved' : b.action === 'reject' ? 'rejected' : 'removed';
      await tx.query('UPDATE media_shares SET status=$2, review_note=$3, reviewed_by=$4, reviewed_at=now() WHERE id=$1', [id, status, b.note || null, actor.id]);
      await tx.query("UPDATE content_reports SET status='resolved' WHERE kind='media' AND target_id=$1 AND status='open'", [id]);
      await notify(tx, m.user_id, { kind: 'media', title: status === 'approved' ? 'Your shared picture or clip is now public' : 'Your shared picture or clip was not published', body: b.note, link: '/profile', dedupeKey: `media:${id}:${status}` });
      await audit(tx, actor.id, `media.${b.action}`, `media:${id}`, { reason: b.reason, from: m.status });
    });
    if (b.action === 'remove') await unlink(join(config.mediaDir, id)).catch(() => undefined);
    res.json({ ok: true });
  });

  return r;
}
