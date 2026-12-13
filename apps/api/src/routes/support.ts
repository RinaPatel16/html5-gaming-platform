import { Router, type Request } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requireRole, requireUser } from '../auth';
import { withTx } from '../db';
import { badRequest, notFound, parse, rateLimit } from '../http';
import { notify } from '../services/engagement';

const CATEGORIES = ['bug', 'game', 'account', 'privacy', 'idea', 'other'] as const;
const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const reason = text(3, 300);

/** Structured bug report (OPS-005). Device details are filled in by the browser, never typed by the player. */
const bugSchema = z.object({
  steps: text(3, 2000),
  expected: text(0, 1000).default(''),
  actual: text(3, 1000),
  device: z.object({
    browser: text(0, 300).default(''),
    os: text(0, 100).default(''),
    viewport: z.string().regex(/^\d{2,5}x\d{2,5}$/).optional(),
    lite: z.boolean().optional(),
    online: z.boolean().optional(),
    page: text(0, 300).optional(),
  }).default({ browser: '', os: '' }),
});

const ticketSchema = z.object({
  category: z.enum(CATEGORIES),
  subject: text(3, 120),
  message: text(3, 4000),
  game: z.string().regex(/^[a-z0-9-]{2,60}$/).optional(),
  bug: bugSchema.optional(),
});

type TicketRow = { id: string; category: string; subject: string; slug: string | null; game_title: string | null; bug: unknown; status: string; priority: string; created_at: Date; updated_at: Date };
const view = (t: TicketRow) => ({ id: t.id, category: t.category, subject: t.subject, game: t.slug, gameTitle: t.game_title, bug: t.bug, status: t.status, priority: t.priority, createdAt: t.created_at, updatedAt: t.updated_at });
const SELECT = `SELECT t.*, g.slug, g.title AS game_title FROM support_tickets t LEFT JOIN games g ON g.id=t.game_id`;

/**
 * Support centre (OPS-005): any signed-in player or guest can open a ticket, with a structured bug report
 * for bugs, and follow the thread. Staff triage, reply and set status and priority; every staff write is audited.
 */
export function supportRoutes(db: pg.Pool) {
  const r = Router();
  const staff = (req: Request) => requireRole(req, 'admin', 'editor');
  const thread = async (ticketId: string) => (await db.query(
    `SELECT m.id, m.staff, m.body, m.created_at, CASE WHEN m.staff THEN 'Joyloop support' ELSE COALESCE(u.display_name, u.username, 'You') END AS author
       FROM support_messages m LEFT JOIN users u ON u.id=m.author_id WHERE m.ticket_id=$1 ORDER BY m.id`, [ticketId])).rows
    .map((m) => ({ id: Number(m.id), staff: m.staff, author: m.author, body: m.body, createdAt: m.created_at }));

  r.post('/support/tickets', rateLimit('support', 10, 60 * 60_000), async (req, res) => {
    const user = requireUser(req);
    const body = parse(ticketSchema, req.body);
    if (body.category === 'bug' && !body.bug) throw badRequest('A bug report needs steps and what happened');
    const open = await db.query("SELECT count(*)::int AS n FROM support_tickets WHERE user_id=$1 AND status<>'resolved'", [user.id]);
    if (open.rows[0].n >= 10) throw badRequest('You have 10 open requests. Please wait for a reply before opening more.');
    const out = await withTx(db, async (tx) => {
      let gameId: string | null = null;
      if (body.game) {
        const g = await tx.query('SELECT id FROM games WHERE slug=$1', [body.game]);
        if (!g.rows[0]) throw notFound('Game');
        gameId = g.rows[0].id;
      }
      const priority = body.category === 'privacy' || body.category === 'account' ? 'high' : 'normal';
      const t = await tx.query('INSERT INTO support_tickets(user_id,category,subject,game_id,bug,priority) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
        [user.id, body.category, body.subject, gameId, body.bug ?? null, priority]);
      await tx.query('INSERT INTO support_messages(ticket_id,author_id,staff,body) VALUES ($1,$2,false,$3)', [t.rows[0].id, user.id, body.message]);
      return t.rows[0].id as string;
    });
    res.status(201).json({ id: out });
  });

  r.get('/support/tickets', async (req, res) => {
    const user = requireUser(req);
    const rows = await db.query<TicketRow>(`${SELECT} WHERE t.user_id=$1 ORDER BY t.updated_at DESC LIMIT 50`, [user.id]);
    res.json({ tickets: rows.rows.map(view) });
  });

  r.get('/support/tickets/:id', async (req, res) => {
    const user = requireUser(req);
    const id = parse(z.string().uuid(), req.params.id);
    const t = (await db.query<TicketRow & { user_id: string }>(`${SELECT} WHERE t.id=$1`, [id])).rows[0];
    const isStaff = user.role === 'admin' || user.role === 'editor';
    if (!t || (t.user_id !== user.id && !isStaff)) throw notFound('Request');
    res.json({ ticket: view(t), messages: await thread(id) });
  });

  r.post('/support/tickets/:id/messages', rateLimit('support-reply', 20, 60 * 60_000), async (req, res) => {
    const user = requireUser(req);
    const id = parse(z.string().uuid(), req.params.id);
    const body = parse(z.object({ body: text(1, 4000) }), req.body);
    await withTx(db, async (tx) => {
      const t = (await tx.query('SELECT user_id FROM support_tickets WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!t || t.user_id !== user.id) throw notFound('Request');
      await tx.query('INSERT INTO support_messages(ticket_id,author_id,staff,body) VALUES ($1,$2,false,$3)', [id, user.id, body.body]);
      // A player reply reopens a resolved or waiting request so staff see it again.
      await tx.query("UPDATE support_tickets SET status='open', updated_at=now() WHERE id=$1", [id]);
    });
    res.status(201).json({ ok: true });
  });

  // ---- Staff ----
  r.get('/admin/support', async (req, res) => {
    staff(req);
    const q = parse(z.object({ status: z.enum(['open', 'waiting', 'resolved', 'all']).default('open'), category: z.enum(CATEGORIES).optional() }), req.query);
    const rows = await db.query<TicketRow & { username: string | null; display_name: string | null; kind: string; messages: number }>(
      `SELECT t.*, g.slug, g.title AS game_title, u.username, u.display_name, u.kind,
         (SELECT count(*)::int FROM support_messages m WHERE m.ticket_id=t.id) AS messages
       FROM support_tickets t LEFT JOIN games g ON g.id=t.game_id JOIN users u ON u.id=t.user_id
       WHERE ($1='all' OR t.status=$1) AND ($2::text IS NULL OR t.category=$2)
       ORDER BY CASE t.priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, t.updated_at LIMIT 100`, [q.status, q.category ?? null]);
    const counts = await db.query("SELECT status, count(*)::int AS n FROM support_tickets GROUP BY status");
    res.json({
      tickets: rows.rows.map((t) => ({ ...view(t), player: t.display_name ?? t.username ?? 'Guest', guest: t.kind === 'guest', messages: t.messages })),
      counts: Object.fromEntries(counts.rows.map((c) => [c.status, c.n])),
    });
  });

  r.post('/admin/support/:id/reply', async (req, res) => {
    const actor = staff(req);
    const id = parse(z.string().uuid(), req.params.id);
    const body = parse(z.object({ body: text(1, 4000), status: z.enum(['open', 'waiting', 'resolved']).default('waiting') }), req.body);
    const owner = await withTx(db, async (tx) => {
      const t = (await tx.query('SELECT user_id, subject, status FROM support_tickets WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!t) throw notFound('Request');
      await tx.query('INSERT INTO support_messages(ticket_id,author_id,staff,body) VALUES ($1,$2,true,$3)', [id, actor.id, body.body]);
      await tx.query('UPDATE support_tickets SET status=$2, updated_at=now() WHERE id=$1', [id, body.status]);
      await tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)',
        [actor.id, 'support.reply', `ticket:${id}`, { before: t.status, after: body.status, reason: 'reply to player' }]);
      return t;
    });
    await notify(db, owner.user_id, { kind: 'support', title: 'Support replied to your request', body: owner.subject, link: `/support?ticket=${id}` });
    res.json({ ok: true });
  });

  r.patch('/admin/support/:id', async (req, res) => {
    const actor = staff(req);
    const id = parse(z.string().uuid(), req.params.id);
    const body = parse(z.object({ status: z.enum(['open', 'waiting', 'resolved']).optional(), priority: z.enum(['low', 'normal', 'high']).optional(), reason }), req.body);
    if (!body.status && !body.priority) throw badRequest('Nothing to change');
    const out = await withTx(db, async (tx) => {
      const t = (await tx.query('SELECT status, priority FROM support_tickets WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!t) throw notFound('Request');
      const after = { status: body.status ?? t.status, priority: body.priority ?? t.priority };
      await tx.query('UPDATE support_tickets SET status=$2, priority=$3, updated_at=now() WHERE id=$1', [id, after.status, after.priority]);
      await tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)',
        [actor.id, 'support.update', `ticket:${id}`, { before: t, after, reason: body.reason }]);
      return after;
    });
    res.json(out);
  });

  return r;
}
