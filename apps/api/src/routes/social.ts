import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import { requirePlayer, requireRole } from '../auth';
import { withTx } from '../db';
import { ApiError, badRequest, notFound, parse, rateLimit } from '../http';
import { notify } from '../services/engagement';

type Db = pg.Pool | pg.PoolClient;
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const FRIEND_CODE = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;
const uuid = z.string().uuid();
const ONLINE_MS = 5 * 60_000;
const MAX_FRIENDS = 200;

/** A player's friend code, created on first use. Sharing it is the only way an under-16 can be added (SOC-021). */
export async function friendCodeFor(db: Db, userId: string): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const cur = (await db.query<{ friend_code: string | null }>('SELECT friend_code FROM users WHERE id=$1', [userId])).rows[0];
    if (cur?.friend_code) return cur.friend_code;
    const raw = Array.from(randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join('');
    const code = `${raw.slice(0, 4)}-${raw.slice(4)}`;
    await db.query('UPDATE users SET friend_code=$2 WHERE id=$1 AND friend_code IS NULL AND NOT EXISTS (SELECT 1 FROM users WHERE friend_code=$2)', [userId, code]);
  }
  throw new Error('Could not allocate a friend code');
}

export async function areFriends(db: Db, a: string, b: string) {
  return !!(await db.query('SELECT 1 FROM friendships WHERE user_id=$1 AND friend_id=$2', [a, b])).rowCount;
}
export async function isBlockedEitherWay(db: Db, a: string, b: string) {
  return !!(await db.query('SELECT 1 FROM blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1)', [a, b])).rowCount;
}
export async function friendIds(db: Db, userId: string): Promise<string[]> {
  return (await db.query<{ friend_id: string }>('SELECT friend_id FROM friendships WHERE user_id=$1', [userId])).rows.map((r) => r.friend_id);
}

const name = (u: { display_name: string | null; username: string | null }) => u.display_name ?? u.username ?? 'Player';

/**
 * Friends, blocking, reporting and presence (SOC-001, SOC-004, SOC-005, SOC-021, SOC-022).
 * Players can send each other friend requests and game challenges, but never free text: there is no messaging.
 * "No player found" is the answer for unknown, blocked and unreachable players alike, so nothing is revealed.
 */
export function socialRoutes(db: pg.Pool) {
  const r = Router();
  const noOne = () => new ApiError(404, 'not_found', 'No player found with that name or code');

  r.get('/me/friends', async (req, res) => {
    const u = requirePlayer(req);
    const code = await friendCodeFor(db, u.id);
    const me = (await db.query('SELECT presence, friend_requests, age_band, share_activity FROM users WHERE id=$1', [u.id])).rows[0];
    const friends = await db.query(`SELECT u.id, u.username, u.display_name, u.avatar, u.presence, u.last_seen_at, g.slug, g.title, f.created_at
        FROM friendships f JOIN users u ON u.id=f.friend_id LEFT JOIN games g ON g.id=u.playing_game_id
        WHERE f.user_id=$1 AND u.deleted_at IS NULL ORDER BY u.last_seen_at DESC NULLS LAST`, [u.id]);
    const incoming = await db.query(`SELECT u.id, u.username, u.display_name, u.avatar, r.created_at FROM friend_requests r JOIN users u ON u.id=r.from_id WHERE r.to_id=$1 AND u.deleted_at IS NULL ORDER BY r.created_at DESC`, [u.id]);
    const outgoing = await db.query(`SELECT u.id, u.username, u.display_name, u.avatar, r.created_at FROM friend_requests r JOIN users u ON u.id=r.to_id WHERE r.from_id=$1 AND u.deleted_at IS NULL ORDER BY r.created_at DESC`, [u.id]);
    const now = Date.now();
    res.json({
      code, settings: { presence: me.presence, requests: me.friend_requests, shareActivity: me.share_activity, under16: me.age_band === '13-15' },
      friends: friends.rows.map((f) => {
        // Presence is shown only if the friend shares it AND I share mine (no lurking).
        const visible = f.presence === 'friends' && me.presence === 'friends';
        const online = visible && f.last_seen_at && now - new Date(f.last_seen_at).getTime() < ONLINE_MS;
        return { id: f.id, username: f.username, name: name(f), avatar: f.avatar, since: f.created_at,
          presence: visible ? { online: !!online, lastSeen: f.last_seen_at, playing: online && f.slug ? { slug: f.slug, title: f.title } : null } : null };
      }),
      incoming: incoming.rows.map((x) => ({ id: x.id, username: x.username, name: name(x), avatar: x.avatar, at: x.created_at })),
      outgoing: outgoing.rows.map((x) => ({ id: x.id, username: x.username, name: name(x), avatar: x.avatar, at: x.created_at })),
    });
  });

  r.put('/me/social', async (req, res) => {
    const u = requirePlayer(req);
    const body = parse(z.object({ presence: z.enum(['friends', 'nobody']), requests: z.enum(['everyone', 'code-only', 'nobody']), shareActivity: z.boolean().optional() }), req.body);
    const band = (await db.query('SELECT age_band FROM users WHERE id=$1', [u.id])).rows[0].age_band;
    if (band === '13-15' && body.requests === 'everyone') throw badRequest('Players under 16 can only be added with their friend code');
    await db.query('UPDATE users SET presence=$2, friend_requests=$3, share_activity=COALESCE($4, share_activity) WHERE id=$1', [u.id, body.presence, body.requests, body.shareActivity ?? null]);
    res.json(body);
  });

  r.post('/me/friends/code/reset', rateLimit('friend-code-reset', 5, 60 * 60_000), async (req, res) => {
    const u = requirePlayer(req);
    await db.query('UPDATE users SET friend_code=NULL WHERE id=$1', [u.id]);
    res.json({ code: await friendCodeFor(db, u.id) });
  });

  r.post('/friends/requests', rateLimit('friend-request', 30, 60 * 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const body = parse(z.union([z.object({ code: z.string().trim().toUpperCase().regex(FRIEND_CODE) }), z.object({ username: z.string().trim().regex(/^[A-Za-z0-9_]{3,20}$/) })]), req.body);
    const out = await withTx(db, async (tx) => {
      const byCode = 'code' in body;
      const t = (await tx.query(`SELECT id, username, display_name, friend_requests, age_band FROM users WHERE kind='player' AND deleted_at IS NULL AND ${byCode ? 'friend_code=$1' : 'username=$1'}`, [byCode ? body.code : body.username])).rows[0];
      if (!t || t.id === u.id) throw noOne();
      const me = (await tx.query('SELECT age_band FROM users WHERE id=$1', [u.id])).rows[0];
      // Who can be reached: by code, anyone who hasn't turned requests off; by name, only adults who allow it,
      // and never across the under-16 / adult line (SOC-021, SOC-022).
      if (t.friend_requests === 'nobody') throw noOne();
      if (!byCode && (t.friend_requests !== 'everyone' || t.age_band === '13-15' || me.age_band === '13-15')) throw noOne();
      if (await isBlockedEitherWay(tx, u.id, t.id)) throw noOne();
      if (await areFriends(tx, u.id, t.id)) return { status: 'already-friends', name: name(t) };
      const count = (await tx.query('SELECT count(*)::int AS n FROM friendships WHERE user_id=$1', [u.id])).rows[0].n;
      if (count >= MAX_FRIENDS) throw badRequest(`You can have up to ${MAX_FRIENDS} friends`);
      // If they already asked me, this accepts.
      const theirs = await tx.query('DELETE FROM friend_requests WHERE from_id=$1 AND to_id=$2', [t.id, u.id]);
      if (theirs.rowCount) {
        await tx.query('INSERT INTO friendships(user_id,friend_id) VALUES ($1,$2),($2,$1) ON CONFLICT DO NOTHING', [u.id, t.id]);
        await notify(tx, t.id, { kind: 'friend', title: `${req.user!.displayName ?? req.user!.username} accepted your friend request`, link: '/friends' });
        return { status: 'friends', name: name(t) };
      }
      const ins = await tx.query('INSERT INTO friend_requests(from_id,to_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [u.id, t.id]);
      if (ins.rowCount) await notify(tx, t.id, { kind: 'friend', title: `${req.user!.displayName ?? req.user!.username} wants to be friends`, link: '/friends', dedupeKey: `friendreq:${u.id}:${t.id}:${Date.now() >> 26}` });
      return { status: 'requested', name: name(t) };
    });
    res.status(out.status === 'requested' ? 201 : 200).json(out);
  });

  r.post('/friends/requests/:id/:action', async (req, res) => {
    const u = requirePlayer(req);
    const id = parse(uuid, req.params.id);
    const action = parse(z.enum(['accept', 'decline', 'cancel']), req.params.action);
    await withTx(db, async (tx) => {
      const [from, to] = action === 'cancel' ? [u.id, id] : [id, u.id];
      const del = await tx.query('DELETE FROM friend_requests WHERE from_id=$1 AND to_id=$2', [from, to]);
      if (!del.rowCount) throw notFound('Friend request');
      if (action === 'accept') {
        if (await isBlockedEitherWay(tx, u.id, id)) throw noOne();
        await tx.query('INSERT INTO friendships(user_id,friend_id) VALUES ($1,$2),($2,$1) ON CONFLICT DO NOTHING', [u.id, id]);
        await notify(tx, id, { kind: 'friend', title: `${req.user!.displayName ?? req.user!.username} accepted your friend request`, link: '/friends' });
      }
    });
    res.json({ ok: true });
  });

  r.delete('/friends/:id', async (req, res) => {
    const u = requirePlayer(req);
    const id = parse(uuid, req.params.id);
    await db.query('DELETE FROM friendships WHERE (user_id=$1 AND friend_id=$2) OR (user_id=$2 AND friend_id=$1)', [u.id, id]);
    res.status(204).end();
  });

  // ---- Blocking: removes any friendship and request, and stops all future contact both ways ----
  r.get('/me/blocks', async (req, res) => {
    const u = requirePlayer(req);
    const out = await db.query('SELECT u.id, u.username, u.display_name, b.created_at FROM blocks b JOIN users u ON u.id=b.blocked_id WHERE b.blocker_id=$1 ORDER BY b.created_at DESC', [u.id]);
    res.json({ items: out.rows.map((b) => ({ id: b.id, username: b.username, name: name(b), at: b.created_at })) });
  });
  r.post('/blocks', rateLimit('block', 60, 60 * 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const body = parse(z.union([z.object({ id: uuid }), z.object({ username: z.string().trim().regex(/^[A-Za-z0-9_]{3,20}$/) })]), req.body);
    await withTx(db, async (tx) => {
      const t = (await tx.query(`SELECT id FROM users WHERE kind='player' AND deleted_at IS NULL AND ${'id' in body ? 'id=$1' : 'username=$1'}`, ['id' in body ? body.id : body.username])).rows[0];
      if (!t || t.id === u.id) throw noOne();
      await tx.query('INSERT INTO blocks(blocker_id,blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [u.id, t.id]);
      await tx.query('DELETE FROM friendships WHERE (user_id=$1 AND friend_id=$2) OR (user_id=$2 AND friend_id=$1)', [u.id, t.id]);
      await tx.query('DELETE FROM friend_requests WHERE (from_id=$1 AND to_id=$2) OR (from_id=$2 AND to_id=$1)', [u.id, t.id]);
      await tx.query('DELETE FROM friend_challenges WHERE (from_id=$1 AND to_id=$2) OR (from_id=$2 AND to_id=$1)', [u.id, t.id]);
    });
    res.status(201).json({ blocked: true });
  });
  r.delete('/blocks/:id', async (req, res) => {
    const u = requirePlayer(req);
    await db.query('DELETE FROM blocks WHERE blocker_id=$1 AND blocked_id=$2', [u.id, parse(uuid, req.params.id)]);
    res.status(204).end();
  });

  // ---- Reporting a player (SOC-021): reviewed by a person; the reporter is never named to the reported player ----
  r.post('/players/report', rateLimit('player-report', 10, 60 * 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const body = parse(z.object({ username: z.string().trim().regex(/^[A-Za-z0-9_]{3,20}$/), reason: z.enum(['name', 'cheating', 'harassment', 'impersonation', 'child-safety', 'other']), note: z.string().trim().max(1000).default(''), block: z.boolean().default(false) }), req.body);
    const t = (await db.query("SELECT id FROM users WHERE kind='player' AND deleted_at IS NULL AND username=$1", [body.username])).rows[0];
    if (!t || t.id === u.id) throw noOne();
    await db.query("INSERT INTO player_reports(reporter_id,reported_id,reason,note) VALUES ($1,$2,$3,$4) ON CONFLICT (reporter_id,reported_id,reason,status) DO UPDATE SET note=EXCLUDED.note", [u.id, t.id, body.reason, body.note]);
    if (body.block) {
      await db.query('INSERT INTO blocks(blocker_id,blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [u.id, t.id]);
      await db.query('DELETE FROM friendships WHERE (user_id=$1 AND friend_id=$2) OR (user_id=$2 AND friend_id=$1)', [u.id, t.id]);
    }
    res.status(201).json({ ok: true, message: 'Thanks. A person will review this report.' });
  });

  r.get('/admin/player-reports', async (req, res) => {
    requireRole(req, 'admin', 'editor');
    const q = parse(z.object({ status: z.enum(['open', 'actioned', 'dismissed']).default('open') }), req.query);
    const out = await db.query(`SELECT p.id, p.reason, p.note, p.status, p.resolution, p.created_at, t.id AS reported_id, t.username AS reported, t.display_name AS reported_name,
        (SELECT count(*)::int FROM player_reports x WHERE x.reported_id=p.reported_id AND x.status='open') AS open_against
      FROM player_reports p JOIN users t ON t.id=p.reported_id WHERE p.status=$1
      ORDER BY CASE p.reason WHEN 'child-safety' THEN 0 WHEN 'harassment' THEN 1 ELSE 2 END, p.created_at LIMIT 100`, [q.status]);
    res.json({ items: out.rows.map((p) => ({ id: p.id, reason: p.reason, note: p.note, status: p.status, resolution: p.resolution, at: p.created_at, reported: { id: p.reported_id, username: p.reported, name: p.reported_name }, openAgainst: p.open_against })) });
  });

  r.post('/admin/player-reports/:id/resolve', async (req, res) => {
    const actor = requireRole(req, 'admin', 'editor');
    const id = parse(uuid, req.params.id);
    const body = parse(z.object({ outcome: z.enum(['actioned', 'dismissed']), resolution: z.string().trim().min(3).max(300) }), req.body);
    await withTx(db, async (tx) => {
      const p = (await tx.query("UPDATE player_reports SET status=$2, resolution=$3, resolved_at=now() WHERE id=$1 AND status='open' RETURNING reporter_id, reported_id", [id, body.outcome, body.resolution])).rows[0];
      if (!p) throw notFound('Open report');
      await tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)', [actor.id, 'player_report.resolve', `user:${p.reported_id}`, { report: id, outcome: body.outcome, reason: body.resolution }]);
      await notify(tx, p.reporter_id, { kind: 'report', title: 'We reviewed your report', body: body.outcome === 'actioned' ? 'We took action. Thank you for helping keep Joyloop safe.' : 'We looked into it and did not find a rule broken this time.', link: '/friends' });
    });
    res.json({ ok: true });
  });

  // ---- Friend challenges (SOC-005): send a finished run's challenge to a friend; no text attached ----
  r.post('/friends/:id/challenges', rateLimit('friend-challenge', 60, 60 * 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const id = parse(uuid, req.params.id);
    const { code } = parse(z.object({ code: z.string().regex(/^[A-Za-z0-9_-]{6,40}$/) }), req.body);
    if (!(await areFriends(db, u.id, id))) throw noOne();
    const c = (await db.query('SELECT c.target_score, g.title FROM challenges c JOIN games g ON g.id=c.game_id WHERE c.code=$1 AND c.expires_at > now()', [code])).rows[0];
    if (!c) throw notFound('Challenge');
    const ins = await db.query('INSERT INTO friend_challenges(from_id,to_id,code) VALUES ($1,$2,$3) ON CONFLICT (to_id, code) DO NOTHING', [u.id, id, code]);
    if (ins.rowCount) await notify(db, id, { kind: 'challenge', title: `${req.user!.displayName ?? req.user!.username} challenged you in ${c.title}`, body: `Beat ${c.target_score}.`, link: `/challenge/${code}` });
    res.status(201).json({ sent: !!ins.rowCount });
  });

  r.get('/me/challenges', async (req, res) => {
    const u = requirePlayer(req);
    const out = await db.query(`SELECT fc.code, fc.created_at, c.target_score, c.expires_at, g.slug, g.title, s.username, s.display_name,
        (SELECT max(gs.score) FROM game_sessions gs WHERE gs.challenge_code=fc.code AND gs.user_id=$1 AND gs.status='finished')::int AS my_best
      FROM friend_challenges fc JOIN challenges c ON c.code=fc.code JOIN games g ON g.id=c.game_id JOIN users s ON s.id=fc.from_id
      WHERE fc.to_id=$1 ORDER BY fc.created_at DESC LIMIT 50`, [u.id]);
    res.json({ items: out.rows.map((x) => ({ code: x.code, from: name(x), game: { slug: x.slug, title: x.title }, target: x.target_score, myBest: x.my_best,
      status: x.my_best === null ? (new Date(x.expires_at) < new Date() ? 'expired' : 'open') : x.my_best > x.target_score ? 'beaten' : 'tried', at: x.created_at })) });
  });

  return r;
}
