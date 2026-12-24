import { randomInt } from 'node:crypto';
import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requirePlayer, requireRole, requireUser } from '../auth';
import { withTx } from '../db';
import { badRequest, conflict, forbidden, notFound, parse, rateLimit } from '../http';
import { screenText } from '../services/moderation';

/** Educator programme (UX-010): verified adult educators run classrooms; learners join by code under a nickname, no account needed. */
export const EDUCATOR_TERMS = 'educator-2026-12';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
const reason = z.string().trim().min(3).max(300);
const nickname = z.string().trim().min(2).max(20).regex(/^[\p{L}\p{N} _-]+$/u, 'Use letters, numbers, spaces, - or _');

export function educationRoutes(db: pg.Pool) {
  const r = Router();
  const enabled = async () => !!(await db.query("SELECT enabled FROM feature_flags WHERE key='educator-programme'")).rows[0]?.enabled;
  const gate = async () => { if (!(await enabled())) throw notFound('Educator programme'); };
  async function verifiedEducator(userId: string) {
    const e = (await db.query<{ status: string }>('SELECT status FROM educators WHERE user_id=$1', [userId])).rows[0];
    if (e?.status !== 'verified') throw forbidden('Only verified educators can run classrooms.');
  }
  async function ownClass(userId: string, id: string) {
    if (!z.uuid().safeParse(id).success) throw notFound('Classroom');
    const c = (await db.query('SELECT * FROM classrooms WHERE id=$1 AND educator_id=$2', [id, userId])).rows[0];
    if (!c) throw notFound('Classroom');
    return c;
  }
  async function classGames(id: string) {
    return (await db.query('SELECT g.id, g.slug, g.title FROM classroom_games cg JOIN games g ON g.id=cg.game_id WHERE cg.classroom_id=$1 ORDER BY g.title', [id])).rows;
  }
  async function setGames(tx: pg.PoolClient, id: string, slugs: string[]) {
    const games = (await tx.query<{ id: string }>("SELECT id FROM games WHERE slug = ANY($1) AND status='published'", [slugs])).rows;
    if (games.length !== new Set(slugs).size) throw badRequest('Pick published games only.');
    await tx.query('DELETE FROM classroom_games WHERE classroom_id=$1', [id]);
    for (const g of games) await tx.query('INSERT INTO classroom_games(classroom_id, game_id) VALUES ($1,$2)', [id, g.id]);
  }

  r.get('/educators/me', async (req, res) => {
    const u = requirePlayer(req);
    const e = (await db.query('SELECT school, role_title AS "roleTitle", status, status_reason AS "statusReason", created_at AS "createdAt" FROM educators WHERE user_id=$1', [u.id])).rows[0] ?? null;
    res.json({ available: await enabled(), terms: EDUCATOR_TERMS, educator: e });
  });
  r.post('/educators/register', rateLimit('educator-register', 5, 60_000), async (req, res) => {
    await gate();
    const u = requirePlayer(req);
    const b = parse(z.object({ school: z.string().trim().min(2).max(120), roleTitle: z.string().trim().min(2).max(60), acceptTerms: z.literal(EDUCATOR_TERMS) }), req.body);
    const me = (await db.query('SELECT age_band, managed_by FROM users WHERE id=$1', [u.id])).rows[0];
    if (me.managed_by || me.age_band !== '18+') throw forbidden('Only adults can apply as educators.');
    const ins = await db.query("INSERT INTO educators(user_id, school, role_title, terms_version) VALUES ($1,$2,$3,$4) ON CONFLICT (user_id) DO NOTHING RETURNING status", [u.id, b.school, b.roleTitle, EDUCATOR_TERMS]);
    if (!ins.rowCount) throw conflict('You have already applied.');
    res.status(201).json({ status: 'pending' });
  });

  r.get('/classrooms', async (req, res) => {
    await gate();
    const u = requirePlayer(req);
    await verifiedEducator(u.id);
    const rows = (await db.query(`SELECT c.id, c.name, c.join_code AS "joinCode", c.status, c.ends_at AS "endsAt",
      (SELECT count(*)::int FROM classroom_members m WHERE m.classroom_id=c.id AND m.removed_at IS NULL) AS members
      FROM classrooms c WHERE c.educator_id=$1 ORDER BY c.created_at DESC`, [u.id])).rows;
    res.json({ items: rows });
  });
  r.post('/classrooms', rateLimit('classroom-create', 10, 60_000), async (req, res) => {
    await gate();
    const u = requirePlayer(req);
    await verifiedEducator(u.id);
    const b = parse(z.object({ name: z.string().trim().min(2).max(60), games: z.array(z.string()).min(1).max(20) }), req.body);
    if (screenText(b.name, { under16: false }).hold) throw badRequest('Please choose another class name.');
    const id = await withTx(db, async (tx) => {
      for (let i = 0; ; i++) {
        const ins = await tx.query<{ id: string }>('INSERT INTO classrooms(educator_id, name, join_code) VALUES ($1,$2,$3) ON CONFLICT (join_code) DO NOTHING RETURNING id', [u.id, b.name, newCode()]);
        if (ins.rows[0]) { await setGames(tx, ins.rows[0].id, b.games); return ins.rows[0].id; }
        if (i > 5) throw new Error('could not pick a join code');
      }
    });
    const c = (await db.query('SELECT join_code FROM classrooms WHERE id=$1', [id])).rows[0];
    res.status(201).json({ id, joinCode: c.join_code });
  });
  r.patch('/classrooms/:id', async (req, res) => {
    await gate();
    const u = requirePlayer(req);
    await verifiedEducator(u.id);
    const c = await ownClass(u.id, req.params.id as string);
    const b = parse(z.object({ name: z.string().trim().min(2).max(60).optional(), games: z.array(z.string()).min(1).max(20).optional(), status: z.enum(['active', 'archived']).optional() }), req.body);
    if (b.name && screenText(b.name, { under16: false }).hold) throw badRequest('Please choose another class name.');
    await withTx(db, async (tx) => {
      if (b.name || b.status) await tx.query('UPDATE classrooms SET name=COALESCE($2,name), status=COALESCE($3,status) WHERE id=$1', [c.id, b.name ?? null, b.status ?? null]);
      if (b.games) await setGames(tx, c.id, b.games);
    });
    res.json({ ok: true });
  });
  r.get('/classrooms/:id', async (req, res) => {
    await gate();
    const u = requirePlayer(req);
    await verifiedEducator(u.id);
    const c = await ownClass(u.id, req.params.id as string);
    // Report: nickname, plays and best score in this class's games since joining. No names, emails or other activity.
    const members = (await db.query(`SELECT m.id, m.nickname, m.joined_at AS "joinedAt",
        count(s.id)::int AS plays, max(s.score) AS best
      FROM classroom_members m
      LEFT JOIN game_sessions s ON s.user_id=m.user_id AND s.status='finished' AND s.finished_at >= m.joined_at
        AND s.game_id IN (SELECT game_id FROM classroom_games WHERE classroom_id=m.classroom_id)
      WHERE m.classroom_id=$1 AND m.removed_at IS NULL GROUP BY m.id ORDER BY m.nickname`, [c.id])).rows;
    res.json({ id: c.id, name: c.name, joinCode: c.join_code, status: c.status, endsAt: c.ends_at, games: await classGames(c.id), members });
  });
  r.delete('/classrooms/:id/members/:member', async (req, res) => {
    await gate();
    const u = requirePlayer(req);
    await verifiedEducator(u.id);
    const c = await ownClass(u.id, req.params.id as string);
    const m = await db.query('UPDATE classroom_members SET removed_at=now() WHERE id=$1 AND classroom_id=$2 AND removed_at IS NULL', [req.params.member, c.id]);
    if (!m.rowCount) throw notFound('Member');
    res.status(204).end();
  });

  // Learners: any session, guest included. The join code is the only key.
  r.post('/classes/join', rateLimit('class-join', 10, 60_000), async (req, res) => {
    await gate();
    const u = requireUser(req);
    const b = parse(z.object({ code: z.string().trim().toUpperCase().length(6), nickname }), req.body);
    if (screenText(b.nickname, { under16: false }).hold) throw badRequest('Please choose another nickname.');
    const c = (await db.query("SELECT id, name FROM classrooms WHERE join_code=$1 AND status='active' AND ends_at > now()", [b.code])).rows[0];
    if (!c) throw notFound('Class');
    const prev = (await db.query('SELECT removed_at FROM classroom_members WHERE classroom_id=$1 AND user_id=$2', [c.id, u.id])).rows[0];
    if (prev?.removed_at) throw forbidden('Your teacher removed you from this class.');
    await db.query('INSERT INTO classroom_members(classroom_id, user_id, nickname) VALUES ($1,$2,$3) ON CONFLICT (classroom_id, user_id) DO UPDATE SET nickname=EXCLUDED.nickname', [c.id, u.id, b.nickname]);
    res.status(201).json({ id: c.id, name: c.name });
  });
  r.get('/classes', async (req, res) => {
    const u = requireUser(req);
    if (!(await enabled())) return void res.json({ items: [] });
    const rows = (await db.query(`SELECT c.id, c.name, m.nickname FROM classroom_members m JOIN classrooms c ON c.id=m.classroom_id
      WHERE m.user_id=$1 AND m.removed_at IS NULL AND c.status='active' ORDER BY m.joined_at DESC`, [u.id])).rows;
    for (const row of rows) row.games = await classGames(row.id);
    res.json({ items: rows });
  });
  r.delete('/classes/:id', async (req, res) => {
    const u = requireUser(req);
    if (!z.uuid().safeParse(req.params.id).success) throw notFound('Class');
    await db.query('DELETE FROM classroom_members WHERE classroom_id=$1 AND user_id=$2 AND removed_at IS NULL', [req.params.id, u.id]);
    res.status(204).end();
  });

  // Staff: verify educators, with a reason.
  r.get('/admin/educators', async (req, res) => {
    requireRole(req, 'admin', 'editor');
    const rows = (await db.query(`SELECT e.user_id AS "userId", u.username, e.school, e.role_title AS "roleTitle", e.status, e.status_reason AS "statusReason", e.created_at AS "createdAt",
      (SELECT count(*)::int FROM classrooms c WHERE c.educator_id=e.user_id) AS classrooms
      FROM educators e JOIN users u ON u.id=e.user_id ORDER BY (e.status='pending') DESC, e.created_at DESC LIMIT 200`)).rows;
    res.json({ items: rows });
  });
  r.post('/admin/educators/:userId/:action', async (req, res) => {
    const staff = requireRole(req, 'admin', 'editor');
    const action = parse(z.enum(['verify', 'suspend']), req.params.action);
    const b = parse(z.object({ reason }), req.body);
    if (!z.uuid().safeParse(req.params.userId).success) throw notFound('Educator');
    await withTx(db, async (tx) => {
      const status = action === 'verify' ? 'verified' : 'suspended';
      const up = await tx.query('UPDATE educators SET status=$2, status_reason=$3 WHERE user_id=$1 RETURNING user_id', [req.params.userId, status, b.reason]);
      if (!up.rowCount) throw notFound('Educator');
      if (status === 'suspended') await tx.query("UPDATE classrooms SET status='archived' WHERE educator_id=$1", [req.params.userId]);
      await tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)', [staff.id, `educator.${action}`, `user:${req.params.userId}`, { reason: b.reason }]);
    });
    res.json({ ok: true });
  });
  return r;
}
