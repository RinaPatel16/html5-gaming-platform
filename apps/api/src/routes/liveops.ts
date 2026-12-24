import { Router, type Request } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { assertSponsorReady } from './economy';
import { requirePlayer, requireRole, requireUser } from '../auth';
import { withTx } from '../db';
import { ApiError, badRequest, conflict, notFound, parse, rateLimit } from '../http';
import { eventChallenge, notify } from '../services/engagement';
import {
  advanceTournament, claimSeason, communityProgress, currentSeason, grantItem, inventory, placementLabel, seasonView, syncEarnedItems,
  type GoalConfig, type SeasonRow,
} from '../services/liveops';
import { displayName, seededGameSlugs } from './play';

const SLUG = z.string().regex(/^[a-z0-9-]{3,60}$/);
const reason = z.string().trim().min(2).max(300);
const isoTime = z.string().datetime({ offset: true });
const localLink = z.string().regex(/^\/[A-Za-z0-9/_\-?=&.#]{0,200}$/, 'Links must be paths on this site');
const DISPUTE_HOURS = 48;

const goalConfig = z.object({ metric: z.enum(['finishes', 'score']), target: z.number().int().min(1).max(100_000_000) });
const eventBody = z.object({
  slug: SLUG, title: z.string().trim().min(3).max(80), description: z.string().max(2000).default(''),
  kind: z.enum(['festival', 'community-goal', 'hosted']), game: z.string().regex(/^[a-z0-9-]{2,60}$/).nullable().default(null),
  startsAt: isoTime, endsAt: isoTime, published: z.boolean().default(false), config: z.record(z.string(), z.unknown()).default({}),
  rewardItem: z.string().regex(/^[a-z0-9-]{2,40}$/).nullable().default(null), reason,
});

type EventRow = { id: string; slug: string; title: string; description: string; kind: string; game_id: string | null; game_slug: string | null; game_title: string | null; starts_at: Date; ends_at: Date; published: boolean; config: Record<string, unknown>; reward_item: string | null; host_state: Record<string, unknown>; sponsor_name?: string | null; sponsor_approved_at?: Date | null };
const status = (from: Date, to: Date, now = new Date()) => (now < from ? 'upcoming' : now >= to ? 'ended' : 'live');

export function liveOpsRoutes(db: pg.Pool) {
  const r = Router();
  const admin = (req: Request) => requireRole(req, 'admin');
  const staff = (req: Request) => requireRole(req, 'admin', 'editor');
  const audit = (tx: pg.PoolClient, actor: string, action: string, target: string, details: object) =>
    tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)', [actor, action, target, details]);

  const EVENT_SELECT = `SELECT e.*, g.slug AS game_slug, g.title AS game_title FROM live_events e LEFT JOIN games g ON g.id=e.game_id WHERE e.deleted_at IS NULL`;
  const eventCard = (e: EventRow) => ({
    slug: e.slug, title: e.title, description: e.description, kind: e.kind, startsAt: e.starts_at, endsAt: e.ends_at, status: status(e.starts_at, e.ends_at),
    game: e.game_slug ? { slug: e.game_slug, title: e.game_title } : null, link: `/events/${e.slug}`,
    hostPhase: e.kind === 'hosted' ? ((e.host_state.phase as string | undefined) ?? 'scheduled') : undefined,
    sponsor: e.sponsor_name && e.sponsor_approved_at ? { name: e.sponsor_name, label: `Sponsored by ${e.sponsor_name}` } : null,
  });

  /* ---------- Cosmetics (USR-016) ---------- */

  r.get('/me/cosmetics', async (req, res) => {
    const u = requireUser(req);
    await withTx(db, (tx) => syncEarnedItems(tx, u.id));
    res.json(await inventory(db, u.id));
  });

  r.put('/me/cosmetics', async (req, res) => {
    const u = requireUser(req);
    const b = parse(z.object({ frame: z.string().max(40).nullable().optional(), title: z.string().max(40).nullable().optional() }), req.body);
    for (const [kind, id] of [['frame', b.frame], ['title', b.title]] as const) {
      if (!id) continue;
      const ok = await db.query(`SELECT 1 FROM cosmetic_items c WHERE c.id=$2 AND c.kind=$3 AND (
          EXISTS (SELECT 1 FROM user_items ui WHERE ui.user_id=$1 AND ui.item_id=c.id)
          OR (c.source='premium' AND EXISTS (SELECT 1 FROM entitlements e WHERE e.user_id=$1 AND e.benefit='premium-cosmetics' AND e.starts_at <= now() AND (e.ends_at IS NULL OR e.ends_at > now()))))`, [u.id, id, kind]);
      if (!ok.rowCount) throw badRequest(`You don't have that ${kind} yet`);
    }
    if (b.frame !== undefined) await db.query('UPDATE users SET equipped_frame=$2 WHERE id=$1', [u.id, b.frame]);
    if (b.title !== undefined) await db.query('UPDATE users SET equipped_title=$2 WHERE id=$1', [u.id, b.title]);
    res.json(await inventory(db, u.id));
  });

  /* ---------- Seasons (GAM-011, TRN-009, DIS-023) ---------- */

  r.get('/season', rateLimit('season', 120, 60_000), async (req, res) => {
    const s = await currentSeason(db);
    const next = (await db.query<SeasonRow>('SELECT * FROM seasons WHERE starts_at > now() ORDER BY starts_at LIMIT 1')).rows[0];
    const past = (await db.query<{ id: string; title: string; ends_at: Date }>('SELECT id, title, ends_at FROM seasons WHERE ends_at <= now() ORDER BY ends_at DESC LIMIT 6')).rows;
    res.json({ current: s ? await seasonView(db, s, req.user?.id) : null, next: next ? { id: next.id, title: next.title, startsAt: next.starts_at } : null, past: past.map((p) => ({ id: p.id, title: p.title, endedAt: p.ends_at })) });
  });

  r.get('/seasons/:id', async (req, res) => {
    const s = (await db.query<SeasonRow>('SELECT * FROM seasons WHERE id=$1 AND starts_at <= now()', [req.params.id])).rows[0];
    if (!s) throw notFound('Season');
    res.json(await seasonView(db, s, req.user?.id));
  });

  r.post('/seasons/:id/claim', rateLimit('season-claim', 30, 60_000), async (req, res) => {
    const u = requireUser(req);
    const b = parse(z.union([z.object({ tier: z.number().int().min(1).max(100) }), z.object({ challenge: z.string().regex(/^[a-z0-9-]{2,40}$/) })]), req.body);
    const out = await withTx(db, (tx) => claimSeason(tx, u.id, req.params.id!, b));
    if ('error' in out) {
      if (out.error === 'unknown') throw notFound('Season reward');
      if (out.error === 'closed') throw conflict('This season has closed');
      throw conflict('Not reached yet');
    }
    res.json({ granted: out.granted, season: await seasonView(db, (await db.query<SeasonRow>('SELECT * FROM seasons WHERE id=$1', [req.params.id])).rows[0]!, u.id) });
  });

  /* ---------- Events engine and calendar (OPS-004, DIS-018) ---------- */

  r.get('/events/calendar', rateLimit('events', 120, 60_000), async (_req, res) => {
    res.json({ items: await calendar() });
  });

  r.get('/events/calendar.ics', rateLimit('events', 60, 60_000), async (_req, res) => {
    const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const esc = (s: string) => s.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Joyloop//Events//EN', 'CALSCALE:GREGORIAN'];
    for (const i of await calendar()) {
      lines.push('BEGIN:VEVENT', `UID:${i.type}-${i.id}@joyloop`, `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(new Date(i.startsAt))}`, `DTEND:${stamp(new Date(i.endsAt))}`, `SUMMARY:${esc(i.title)}`, `URL:${i.link}`, 'END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    res.type('text/calendar').setHeader('Content-Disposition', 'attachment; filename="joyloop-events.ics"');
    res.send(lines.join('\r\n'));
  });

  async function calendar() {
    const now = new Date();
    const items: { type: string; id: string; title: string; startsAt: string; endsAt: string; status: string; link: string; kind?: string }[] = [];
    const evs = (await db.query<EventRow>(`${EVENT_SELECT} AND e.published AND e.ends_at > now() - interval '30 days' AND e.starts_at < now() + interval '90 days' ORDER BY e.starts_at`)).rows;
    for (const e of evs) items.push({ type: 'event', id: e.slug, title: e.title, kind: e.kind, startsAt: e.starts_at.toISOString(), endsAt: e.ends_at.toISOString(), status: status(e.starts_at, e.ends_at, now), link: `/events/${e.slug}` });
    const trs = (await db.query(`SELECT slug, title, starts_at, rounds, round_hours, capacity, status FROM tournaments WHERE deleted_at IS NULL AND status <> 'cancelled' AND starts_at < now() + interval '90 days' AND starts_at + (round_hours * 6) * interval '1 hour' > now() - interval '30 days' ORDER BY starts_at`)).rows;
    for (const t of trs) {
      const end = new Date(t.starts_at.getTime() + (t.rounds ?? Math.log2(t.capacity)) * t.round_hours * 3600_000);
      items.push({ type: 'tournament', id: t.slug, title: t.title, startsAt: t.starts_at.toISOString(), endsAt: end.toISOString(), status: t.status === 'finished' ? 'ended' : status(t.starts_at, end, now), link: `/tournaments/${t.slug}` });
    }
    const seasons = (await db.query<SeasonRow>(`SELECT * FROM seasons WHERE ends_at > now() - interval '30 days' AND starts_at < now() + interval '90 days' ORDER BY starts_at`)).rows;
    for (const s of seasons) items.push({ type: 'season', id: s.id, title: s.title, startsAt: s.starts_at.toISOString(), endsAt: s.ends_at.toISOString(), status: status(s.starts_at, s.ends_at, now), link: '/season' });
    const slugs = await seededGameSlugs(db);
    if (slugs.length) {
      for (const period of ['weekly', 'monthly'] as const) {
        const ev = eventChallenge(period, slugs, now);
        items.push({ type: 'challenge', id: ev.key, title: `${period === 'weekly' ? 'Weekly' : 'Monthly'} challenge`, startsAt: new Date(`${ev.start}T00:00:00Z`).toISOString(), endsAt: new Date(ev.endsAt).toISOString(), status: 'live', link: '/quests' });
      }
    }
    return items.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  }

  /** Home page strip (DIS-018, DIS-023): what's live right now, and the current season. */
  r.get('/events/live', rateLimit('events', 240, 60_000), async (req, res) => {
    const evs = (await db.query<EventRow>(`${EVENT_SELECT} AND e.published AND e.starts_at <= now() AND e.ends_at > now() ORDER BY e.ends_at LIMIT 6`)).rows;
    const trs = (await db.query(`SELECT t.slug, t.title, t.status, g.title AS game_title FROM tournaments t JOIN games g ON g.id=t.game_id WHERE t.deleted_at IS NULL AND (t.status='running' OR (t.status='scheduled' AND t.registration_opens <= now())) ORDER BY t.starts_at LIMIT 4`)).rows;
    const s = await currentSeason(db);
    const mine = s && req.user ? (await db.query<{ points: number }>('SELECT points FROM season_points WHERE user_id=$1 AND season_id=$2', [req.user.id, s.id])).rows[0]?.points ?? 0 : null;
    res.json({
      events: evs.map(eventCard),
      tournaments: trs.map((t) => ({ slug: t.slug, title: t.title, status: t.status, gameTitle: t.game_title, link: `/tournaments/${t.slug}` })),
      season: s ? { id: s.id, title: s.title, theme: s.theme, endsAt: s.ends_at, myPoints: mine, nextTier: mine === null ? null : s.tiers.find((t) => t.points > mine) ?? null } : null,
    });
  });

  r.get('/live-events/:slug', rateLimit('events', 240, 60_000), async (req, res) => {
    const e = (await db.query<EventRow>(`${EVENT_SELECT} AND e.slug=$1 AND e.published`, [req.params.slug])).rows[0];
    if (!e) throw notFound('Event');
    const out: Record<string, unknown> = { ...eventCard(e), rewardItem: e.reward_item ? (await db.query('SELECT id, name, kind, style FROM cosmetic_items WHERE id=$1', [e.reward_item])).rows[0] : null };
    if (e.kind === 'community-goal') {
      const p = await communityProgress(db, { ...e, config: e.config as unknown as GoalConfig }, req.user?.id);
      out.goal = p;
      out.claimable = !!(req.user && p.complete && p.myContribution > 0 && e.reward_item);
      out.claimed = !!(req.user && e.reward_item && (await db.query('SELECT 1 FROM user_items WHERE user_id=$1 AND item_id=$2', [req.user.id, e.reward_item])).rowCount);
    }
    if (e.kind === 'festival' && e.game_id) {
      const g = (await db.query('SELECT verification, default_variant FROM games WHERE id=$1', [e.game_id])).rows[0];
      const integ = g.verification === 'replay' ? ['verified', 'reviewed'] : ['verified', 'plausible', 'reviewed'];
      const board = await db.query(`SELECT * FROM (SELECT DISTINCT ON (s.user_id) s.user_id, s.score, s.finished_at, u.username, u.display_name, u.kind, u.id, u.show_on_leaderboards
          FROM game_sessions s JOIN users u ON u.id=s.user_id WHERE s.game_id=$1 AND s.mode='ranked' AND s.status='finished' AND NOT s.assisted AND s.integrity = ANY($2)
          AND s.finished_at >= $3 AND s.finished_at < $4 AND u.deleted_at IS NULL ORDER BY s.user_id, s.score DESC, s.finished_at ASC) b ORDER BY score DESC, finished_at ASC LIMIT 20`, [e.game_id, integ, e.starts_at, e.ends_at]);
      out.board = board.rows.map((a, i) => ({ rank: i + 1, name: displayName(a), score: a.score, isMe: a.user_id === req.user?.id }));
      out.claimable = !!(req.user && e.reward_item && board.rows.some((a) => a.user_id === req.user!.id)) || !!(req.user && e.reward_item && (await db.query(`SELECT 1 FROM game_sessions WHERE user_id=$1 AND game_id=$2 AND status='finished' AND finished_at >= $3 AND finished_at < $4 AND mode <> 'practice' LIMIT 1`, [req.user.id, e.game_id, e.starts_at, e.ends_at])).rowCount);
      out.claimed = !!(req.user && e.reward_item && (await db.query('SELECT 1 FROM user_items WHERE user_id=$1 AND item_id=$2', [req.user.id, e.reward_item])).rowCount);
    }
    if (e.kind === 'hosted') {
      out.host = { phase: e.host_state.phase ?? 'scheduled', message: e.host_state.message ?? '', spotlight: e.host_state.spotlight ?? null, updatedAt: e.host_state.updatedAt ?? null };
      out.attending = (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM event_rsvps WHERE event_id=$1', [e.id])).rows[0]!.n;
      out.rsvp = !!(req.user && (await db.query('SELECT 1 FROM event_rsvps WHERE event_id=$1 AND user_id=$2', [e.id, req.user.id])).rowCount);
    }
    res.json(out);
  });

  /** Claim an event reward (TRN-006 community goals, festivals). Granted once through the ledger. */
  r.post('/live-events/:slug/claim', rateLimit('event-claim', 20, 60_000), async (req, res) => {
    const u = requireUser(req);
    const e = (await db.query<EventRow>(`${EVENT_SELECT} AND e.slug=$1 AND e.published`, [req.params.slug])).rows[0];
    if (!e || !e.reward_item) throw notFound('Event reward');
    if (e.kind === 'community-goal') {
      const p = await communityProgress(db, { ...e, config: e.config as unknown as GoalConfig }, u.id);
      if (!p.complete) throw conflict('The community has not reached the goal yet');
      if (p.myContribution <= 0) throw conflict('Play during the event to share the reward');
    } else if (e.kind === 'festival') {
      const played = await db.query(`SELECT 1 FROM game_sessions WHERE user_id=$1 AND ($2::uuid IS NULL OR game_id=$2) AND status='finished' AND finished_at >= $3 AND finished_at < $4 AND mode <> 'practice' LIMIT 1`, [u.id, e.game_id, e.starts_at, e.ends_at]);
      if (!played.rowCount) throw conflict('Finish a run during the festival to collect this');
    } else throw notFound('Event reward');
    const granted = await withTx(db, (tx) => grantItem(tx, u.id, e.reward_item!, `event:${e.slug}`));
    res.json({ granted, item: e.reward_item });
  });

  /** SOC-020: say you'll attend a hosted event; you're told when the host goes live. */
  r.post('/live-events/:slug/rsvp', rateLimit('rsvp', 30, 60_000), async (req, res) => {
    const u = requireUser(req);
    const b = parse(z.object({ attending: z.boolean() }), req.body);
    const e = (await db.query<EventRow>(`${EVENT_SELECT} AND e.slug=$1 AND e.published AND e.kind='hosted' AND e.ends_at > now()`, [req.params.slug])).rows[0];
    if (!e) throw notFound('Event');
    if (b.attending) await db.query('INSERT INTO event_rsvps(event_id,user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [e.id, u.id]);
    else await db.query('DELETE FROM event_rsvps WHERE event_id=$1 AND user_id=$2', [e.id, u.id]);
    res.json({ rsvp: b.attending });
  });

  /* ---------- Admin: events calendar (ADM-010, OPS-004) ---------- */

  async function validateEvent(b: z.infer<typeof eventBody>) {
    if (Date.parse(b.endsAt) <= Date.parse(b.startsAt)) throw badRequest('The event must end after it starts');
    if (b.kind === 'community-goal') { const c = goalConfig.safeParse(b.config); if (!c.success) throw badRequest('A community goal needs a metric (finishes or score) and a target'); b.config = c.data; }
    else b.config = {};
    let gameId: string | null = null;
    if (b.game) { gameId = (await db.query<{ id: string }>("SELECT id FROM games WHERE slug=$1 AND status='published'", [b.game])).rows[0]?.id ?? null; if (!gameId) throw badRequest('Unknown game'); }
    if (b.kind === 'festival' && !gameId) throw badRequest('A festival spotlights one game');
    if (b.rewardItem && !(await db.query("SELECT 1 FROM cosmetic_items WHERE id=$1 AND source IN ('event','tournament')", [b.rewardItem])).rowCount) throw badRequest('Rewards must be event items');
    return gameId;
  }

  r.get('/admin/events', async (req, res) => {
    staff(req);
    const rows = (await db.query<EventRow>(`${EVENT_SELECT} ORDER BY e.starts_at DESC LIMIT 200`)).rows;
    res.json({ items: rows.map((e) => ({ ...eventCard(e), published: e.published, config: e.config, rewardItem: e.reward_item, hostState: e.host_state })) });
  });

  r.post('/admin/events', async (req, res) => {
    const actor = admin(req);
    const b = parse(eventBody, req.body);
    const gameId = await validateEvent(b);
    await withTx(db, async (tx) => {
      const ins = await tx.query('INSERT INTO live_events(slug,title,description,kind,game_id,starts_at,ends_at,published,config,reward_item,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (slug) DO NOTHING RETURNING id',
        [b.slug, b.title, b.description, b.kind, gameId, b.startsAt, b.endsAt, b.published, b.config, b.rewardItem, actor.id]);
      if (!ins.rowCount) throw conflict('An event with that address already exists');
      await audit(tx, actor.id, 'event.create', `event:${b.slug}`, { kind: b.kind, published: b.published, reason: b.reason });
    });
    res.status(201).json({ slug: b.slug });
  });

  r.put('/admin/events/:slug', async (req, res) => {
    const actor = admin(req);
    const b = parse(eventBody, { ...req.body, slug: req.params.slug });
    const gameId = await validateEvent(b);
    await withTx(db, async (tx) => {
      if (b.published) await assertSponsorReady(tx, b.slug); // TRN-007
      const up = await tx.query('UPDATE live_events SET title=$2, description=$3, kind=$4, game_id=$5, starts_at=$6, ends_at=$7, published=$8, config=$9, reward_item=$10, updated_at=now() WHERE slug=$1 AND deleted_at IS NULL',
        [b.slug, b.title, b.description, b.kind, gameId, b.startsAt, b.endsAt, b.published, b.config, b.rewardItem]);
      if (!up.rowCount) throw notFound('Event');
      await audit(tx, actor.id, 'event.update', `event:${b.slug}`, { published: b.published, reason: b.reason });
    });
    res.json({ ok: true });
  });

  r.delete('/admin/events/:slug', async (req, res) => {
    const actor = admin(req);
    const b = parse(z.object({ reason }), req.body);
    await withTx(db, async (tx) => {
      const up = await tx.query('UPDATE live_events SET deleted_at=now(), published=false WHERE slug=$1 AND deleted_at IS NULL', [req.params.slug]);
      if (!up.rowCount) throw notFound('Event');
      await audit(tx, actor.id, 'event.delete', `event:${req.params.slug}`, { reason: b.reason });
    });
    res.json({ ok: true });
  });

  /** SOC-020 host controls: go live, pause, resume, end, post a message and spotlight a game. */
  r.post('/admin/events/:slug/host', async (req, res) => {
    const actor = staff(req);
    const b = parse(z.object({ action: z.enum(['start', 'pause', 'resume', 'end', 'message']), message: z.string().trim().max(280).optional(), spotlight: z.string().regex(/^[a-z0-9-]{2,60}$/).nullable().optional(), reason }), req.body);
    const out = await withTx(db, async (tx) => {
      const e = (await tx.query<EventRow>(`${EVENT_SELECT} AND e.slug=$1 AND e.kind='hosted' FOR UPDATE OF e`, [req.params.slug])).rows[0];
      if (!e) throw notFound('Hosted event');
      const cur = (e.host_state.phase as string | undefined) ?? 'scheduled';
      const next: Record<string, string> = { start: 'live', pause: 'paused', resume: 'live', end: 'ended', message: cur };
      const allowed: Record<string, string[]> = { start: ['scheduled'], pause: ['live'], resume: ['paused'], end: ['live', 'paused'], message: ['scheduled', 'live', 'paused'] };
      if (!allowed[b.action]!.includes(cur)) throw conflict(`Can't ${b.action} while the event is ${cur}`);
      if (b.spotlight && !(await tx.query("SELECT 1 FROM games WHERE slug=$1 AND status='published'", [b.spotlight])).rowCount) throw badRequest('Unknown game');
      const state = { ...e.host_state, phase: next[b.action], updatedAt: new Date().toISOString(), ...(b.message !== undefined ? { message: b.message } : {}), ...(b.spotlight !== undefined ? { spotlight: b.spotlight } : {}) };
      await tx.query('UPDATE live_events SET host_state=$2, updated_at=now() WHERE id=$1', [e.id, state]);
      await audit(tx, actor.id, `event.host.${b.action}`, `event:${e.slug}`, { reason: b.reason, message: b.message ?? null });
      if (b.action === 'start') {
        const rs = (await tx.query<{ user_id: string }>('SELECT user_id FROM event_rsvps WHERE event_id=$1', [e.id])).rows;
        for (const x of rs) await notify(tx, x.user_id, { kind: 'event', title: `${e.title} is live now`, body: b.message ?? 'Join in.', link: `/events/${e.slug}`, dedupeKey: `event-live:${e.id}:${x.user_id}` });
      }
      return state;
    });
    res.json({ host: out });
  });

  /* ---------- Admin: notification broadcasts (ADM-010) ---------- */

  r.get('/admin/broadcasts', async (req, res) => {
    staff(req);
    res.json({ items: (await db.query('SELECT id, title, body, link, audience, recipients, created_at FROM broadcasts ORDER BY created_at DESC LIMIT 50')).rows });
  });

  r.post('/admin/broadcasts', async (req, res) => {
    const actor = admin(req);
    const b = parse(z.object({ title: z.string().trim().min(3).max(120), body: z.string().trim().max(500).default(''), link: localLink.nullable().default(null), audience: z.enum(['everyone', 'players', 'guests']), reason }), req.body);
    const out = await withTx(db, async (tx) => {
      await tx.query('LOCK TABLE broadcasts IN EXCLUSIVE MODE');
      if ((await tx.query("SELECT 1 FROM broadcasts WHERE created_at > now() - interval '10 minutes'")).rowCount) throw new ApiError(429, 'rate_limited', 'One broadcast every 10 minutes, so players are not flooded');
      const bc = (await tx.query<{ id: string }>('INSERT INTO broadcasts(title,body,link,audience,created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id', [b.title, b.body, b.link, b.audience, actor.id])).rows[0]!;
      const kinds = b.audience === 'everyone' ? ['player', 'guest'] : b.audience === 'players' ? ['player'] : ['guest'];
      const sent = await tx.query(`INSERT INTO notifications(user_id,kind,title,body,link,dedupe_key)
        SELECT id, 'broadcast', $1, $2, $3, 'broadcast:' || $4 || ':' || id FROM users WHERE deleted_at IS NULL AND kind = ANY($5)
          AND NOT (suspended_at IS NOT NULL AND (suspended_until IS NULL OR suspended_until > now()))
        ON CONFLICT (dedupe_key) DO NOTHING`, [b.title, b.body, b.link, bc.id, kinds]);
      await tx.query('UPDATE broadcasts SET recipients=$2 WHERE id=$1', [bc.id, sent.rowCount]);
      await audit(tx, actor.id, 'broadcast.send', `broadcast:${bc.id}`, { audience: b.audience, recipients: sent.rowCount, reason: b.reason });
      return { id: bc.id, recipients: sent.rowCount ?? 0 };
    });
    res.status(201).json(out);
  });

  /* ---------- Admin: achievement editing (ADM-010) ---------- */

  r.get('/admin/achievements', async (req, res) => {
    staff(req);
    res.json({ items: (await db.query(`SELECT a.id, a.name, a.description, a.xp, a.edited_at, g.slug AS game FROM achievements a LEFT JOIN games g ON g.id=a.game_id ORDER BY g.slug NULLS FIRST, a.id`)).rows });
  });

  r.patch('/admin/achievements/:id', async (req, res) => {
    const actor = admin(req);
    const b = parse(z.object({ name: z.string().trim().min(2).max(60).optional(), description: z.string().trim().min(2).max(200).optional(), xp: z.number().int().min(0).max(500).optional(), reason }), req.body);
    await withTx(db, async (tx) => {
      const before = (await tx.query('SELECT name, description, xp FROM achievements WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
      if (!before) throw notFound('Achievement');
      await tx.query('UPDATE achievements SET name=COALESCE($2,name), description=COALESCE($3,description), xp=COALESCE($4,xp), edited_at=now() WHERE id=$1', [req.params.id, b.name ?? null, b.description ?? null, b.xp ?? null]);
      // XP already granted stays granted: the ledger is append-only; a new value applies to future unlocks.
      await audit(tx, actor.id, 'achievement.update', `achievement:${req.params.id}`, { before, after: { name: b.name, description: b.description, xp: b.xp }, reason: b.reason });
    });
    res.json({ ok: true });
  });

  /* ---------- Cross-game rankings (SCR-008) ---------- */

  r.get('/rankings', rateLimit('rankings', 60, 60_000), async (req, res) => {
    const q = parse(z.object({ period: z.enum(['month', 'season']).default('month'), version: z.string().regex(/^v\d{1,3}$/).optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }), req.query);
    const rule = (await db.query<{ version: string; description: string; config: { perGame: number; minPlayers: number; topGames: number }; active_from: Date }>(
      q.version ? 'SELECT * FROM ranking_rules WHERE version=$1' : 'SELECT * FROM ranking_rules WHERE active_from <= now() ORDER BY active_from DESC LIMIT 1', q.version ? [q.version] : [])).rows[0];
    if (!rule) throw notFound('Ranking rules');
    let from: Date, to: Date, label: string;
    if (q.period === 'season') {
      const s = await currentSeason(db);
      if (!s) throw notFound('Current season');
      from = s.starts_at; to = s.ends_at; label = s.title;
    } else {
      const now = new Date();
      from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)); to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
      label = from.toLocaleString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    }
    const c = rule.config;
    const out = await db.query(`WITH best AS (
        SELECT DISTINCT ON (s.game_id, s.user_id) s.game_id, s.user_id, s.score, s.finished_at FROM game_sessions s JOIN games g ON g.id=s.game_id
        WHERE g.status='published' AND s.status='finished' AND s.mode='ranked' AND NOT s.assisted AND s.variant=g.default_variant
          AND s.integrity = ANY(CASE WHEN g.verification='replay' THEN ARRAY['verified','reviewed'] ELSE ARRAY['verified','plausible','reviewed'] END)
          AND s.finished_at >= $1 AND s.finished_at < $2
          AND s.finished_at > COALESCE((SELECT reset_at FROM board_resets br WHERE br.game_id=s.game_id AND br.variant=s.variant), '-infinity')
        ORDER BY s.game_id, s.user_id, s.score DESC, s.finished_at ASC)
      , ranked AS (SELECT b.*, rank() OVER (PARTITION BY b.game_id ORDER BY b.score DESC, b.finished_at ASC) AS r, count(*) OVER (PARTITION BY b.game_id) AS n FROM best b JOIN users u ON u.id=b.user_id AND u.deleted_at IS NULL)
      , pts AS (SELECT user_id, game_id, round($3::numeric * (n - r + 1) / n)::int AS p FROM ranked WHERE n >= $4)
      , top AS (SELECT user_id, game_id, p, row_number() OVER (PARTITION BY user_id ORDER BY p DESC, game_id) AS k FROM pts)
      , tot AS (SELECT user_id, sum(p)::int AS points, count(*)::int AS games FROM top WHERE k <= $5 GROUP BY user_id)
      , fin AS (SELECT t.*, rank() OVER (ORDER BY t.points DESC)::int AS rank, count(*) OVER ()::int AS total FROM tot t)
      SELECT f.*, u.username, u.display_name, u.kind, u.id, u.show_on_leaderboards FROM fin f JOIN users u ON u.id=f.user_id
      WHERE f.rank <= $6 OR f.user_id = $7 ORDER BY f.rank, f.user_id LIMIT $6 + 1`, [from, to, c.perGame, c.minPlayers, c.topGames, q.limit, req.user?.id ?? null]);
    const rows = out.rows.map((x) => ({ rank: x.rank as number, name: displayName(x), points: x.points as number, games: x.games as number, isMe: x.user_id === req.user?.id }));
    const versions = (await db.query<{ version: string }>('SELECT version FROM ranking_rules ORDER BY active_from')).rows.map((v) => v.version);
    res.json({ period: q.period, label, from, to, rules: { version: rule.version, description: rule.description, config: c, versions }, entries: rows.filter((x) => x.rank <= q.limit).slice(0, q.limit), me: rows.find((x) => x.isMe) ?? null, totalPlayers: out.rows[0]?.total ?? 0 });
  });

  /* ---------- Tournaments (TRN-004) ---------- */

  type TRow = { id: string; slug: string; title: string; description: string; game_slug: string; game_title: string; variant: string; capacity: number; registration_opens: Date; starts_at: Date; round_hours: number; status: string; rounds: number | null; champion: string | null; reward_item: string | null };
  const T_SELECT = `SELECT t.*, g.slug AS game_slug, g.title AS game_title FROM tournaments t JOIN games g ON g.id=t.game_id WHERE t.deleted_at IS NULL`;
  const nameRow = 'u.username, u.display_name, u.kind, u.id, u.show_on_leaderboards';

  async function tournamentView(slug: string, viewer?: string) {
    const id = (await db.query<{ id: string }>('SELECT id FROM tournaments WHERE slug=$1 AND deleted_at IS NULL', [slug])).rows[0]?.id;
    if (!id) throw notFound('Tournament');
    await withTx(db, (tx) => advanceTournament(tx, id));
    const t = (await db.query<TRow>(`${T_SELECT} AND t.id=$1`, [id])).rows[0]!;
    const entries = (await db.query(`SELECT e.user_id, e.seed, ${nameRow} FROM tournament_entries e JOIN users u ON u.id=e.user_id WHERE e.tournament_id=$1 ORDER BY e.seed NULLS LAST, e.registered_at`, [id])).rows;
    const names = new Map(entries.map((e) => [e.user_id as string, displayName(e)]));
    const matches = (await db.query('SELECT * FROM tournament_matches WHERE tournament_id=$1 ORDER BY round, slot', [id])).rows;
    const rounds = t.rounds ?? Math.log2(t.capacity);
    const reached = new Map<string, number>();
    for (const m of matches) for (const p of [m.a, m.b]) if (p) reached.set(p, Math.max(reached.get(p) ?? 0, m.round));
    const disputes = viewer ? (await db.query('SELECT d.match_id, d.status, d.resolution FROM tournament_disputes d JOIN tournament_matches m ON m.id=d.match_id WHERE m.tournament_id=$1 AND d.user_id=$2', [id, viewer])).rows : [];
    const now = new Date();
    const regOpen = t.status === 'scheduled' && now >= t.registration_opens && now < t.starts_at;
    return {
      slug: t.slug, title: t.title, description: t.description, game: { slug: t.game_slug, title: t.game_title }, variant: t.variant, capacity: t.capacity,
      registrationOpens: t.registration_opens, startsAt: t.starts_at, roundHours: t.round_hours, status: t.status, rounds,
      registrationOpen: regOpen, registered: viewer ? names.has(viewer) : false, entrants: entries.length,
      rewardItem: t.reward_item ? (await db.query('SELECT id, name, kind, style FROM cosmetic_items WHERE id=$1', [t.reward_item])).rows[0] : null,
      champion: t.champion ? names.get(t.champion) ?? 'Player' : null,
      roundsInfo: Array.from({ length: rounds }, (_, i) => ({ round: i + 1, from: new Date(t.starts_at.getTime() + i * t.round_hours * 3600_000), to: new Date(t.starts_at.getTime() + (i + 1) * t.round_hours * 3600_000) })),
      matches: matches.map((m) => ({
        id: Number(m.id), round: m.round, slot: m.slot, a: m.a ? names.get(m.a) ?? 'Player' : null, b: m.b ? names.get(m.b) ?? 'Player' : (m.decided_by === 'bye' ? 'Bye' : null),
        aScore: m.a_score, bScore: m.b_score, winner: m.winner ? (m.winner === m.a ? 'a' : 'b') : null, decidedBy: m.decided_by, decidedAt: m.decided_at,
        mine: !!viewer && (m.a === viewer || m.b === viewer),
        canDispute: !!viewer && (m.a === viewer || m.b === viewer) && !!m.decided_at && m.decided_by !== 'bye' && now.getTime() - new Date(m.decided_at).getTime() < DISPUTE_HOURS * 3600_000 && !disputes.some((d) => Number(d.match_id) === Number(m.id)),
        dispute: disputes.find((d) => Number(d.match_id) === Number(m.id)) ?? null,
      })),
      standings: t.status === 'running' || t.status === 'finished'
        ? entries.map((e) => ({ name: displayName(e), seed: e.seed, reached: reached.get(e.user_id) ?? 1, placement: placementLabel(reached.get(e.user_id) ?? 1, rounds, t.champion === e.user_id), isMe: e.user_id === viewer }))
            .sort((a, b) => Number(b.placement === 'Champion') - Number(a.placement === 'Champion') || b.reached - a.reached || (a.seed ?? 99) - (b.seed ?? 99))
        : entries.map((e) => ({ name: displayName(e), seed: null, reached: 0, placement: 'Registered', isMe: e.user_id === viewer })),
      rules: `Single elimination. Each round lasts ${t.round_hours} hours: play ${t.game_title} in ranked mode and your best confirmed score without hints in that window is your round score. Higher score goes through; a tie goes to whoever reached it first. If only one player plays, they go through; if neither plays, the higher seed does. Seeds come from all-time best scores. Rewards are badges and frames only, never money or prizes. You can dispute a result within ${DISPUTE_HOURS} hours.`,
    };
  }

  r.get('/tournaments', rateLimit('tournaments', 120, 60_000), async (_req, res) => {
    const rows = (await db.query<TRow & { entrants: number }>(`${T_SELECT} AND t.status <> 'cancelled' ORDER BY (t.status='finished'), t.starts_at DESC LIMIT 50`.replace('SELECT t.*,', 'SELECT t.*, (SELECT count(*)::int FROM tournament_entries e WHERE e.tournament_id=t.id) AS entrants,'))).rows;
    res.json({ items: rows.map((t) => ({ slug: t.slug, title: t.title, game: { slug: t.game_slug, title: t.game_title }, status: t.status, startsAt: t.starts_at, registrationOpens: t.registration_opens, capacity: t.capacity, entrants: t.entrants })) });
  });

  r.get('/tournaments/:slug', rateLimit('tournaments', 240, 60_000), async (req, res) => {
    res.json(await tournamentView(req.params.slug!, req.user?.id));
  });

  r.post('/tournaments/:slug/register', rateLimit('tournament-register', 20, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    await withTx(db, async (tx) => {
      const t = (await tx.query<TRow>(`${T_SELECT} AND t.slug=$1 FOR UPDATE OF t`, [req.params.slug])).rows[0];
      if (!t) throw notFound('Tournament');
      const now = new Date();
      if (t.status !== 'scheduled' || now < t.registration_opens || now >= t.starts_at) throw conflict('Registration is closed');
      const n = (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM tournament_entries WHERE tournament_id=$1', [t.id])).rows[0]!.n;
      if (n >= t.capacity) throw conflict('This tournament is full');
      await tx.query('INSERT INTO tournament_entries(tournament_id,user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [t.id, u.id]);
    });
    res.json(await tournamentView(req.params.slug!, u.id));
  });

  r.delete('/tournaments/:slug/register', async (req, res) => {
    const u = requirePlayer(req);
    const t = (await db.query<TRow>(`${T_SELECT} AND t.slug=$1`, [req.params.slug])).rows[0];
    if (!t) throw notFound('Tournament');
    if (t.status !== 'scheduled' || new Date() >= t.starts_at) throw conflict('The tournament has started');
    await db.query('DELETE FROM tournament_entries WHERE tournament_id=$1 AND user_id=$2', [t.id, u.id]);
    res.json(await tournamentView(req.params.slug!, u.id));
  });

  r.post('/tournaments/:slug/matches/:id/dispute', rateLimit('dispute', 5, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const b = parse(z.object({ reason: z.string().trim().min(10).max(1000) }), req.body);
    const id = parse(z.coerce.number().int().positive(), req.params.id);
    const m = (await db.query(`SELECT m.*, t.slug FROM tournament_matches m JOIN tournaments t ON t.id=m.tournament_id WHERE m.id=$1 AND t.slug=$2`, [id, req.params.slug])).rows[0];
    if (!m || (m.a !== u.id && m.b !== u.id)) throw notFound('Match');
    if (!m.decided_at || m.decided_by === 'bye') throw conflict('This match has no result to dispute');
    if (Date.now() - new Date(m.decided_at).getTime() >= DISPUTE_HOURS * 3600_000) throw conflict(`Disputes close ${DISPUTE_HOURS} hours after a result`);
    const ins = await db.query('INSERT INTO tournament_disputes(match_id,user_id,reason) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id', [id, u.id, b.reason]);
    if (!ins.rowCount) throw conflict('You already disputed this match');
    res.status(201).json({ id: ins.rows[0].id, status: 'open' });
  });

  /* ---------- Admin: tournaments (ADM-010) ---------- */

  r.get('/admin/tournaments', async (req, res) => {
    staff(req);
    const rows = (await db.query(`${T_SELECT} ORDER BY t.starts_at DESC LIMIT 100`.replace('SELECT t.*,', 'SELECT t.*, (SELECT count(*)::int FROM tournament_entries e WHERE e.tournament_id=t.id) AS entrants,'))).rows;
    const disputes = (await db.query(`SELECT d.id AS dispute_id, d.reason, d.status, d.created_at, m.id AS match_id, m.round, m.slot, m.a_score, m.b_score, m.winner = m.a AS a_won, t.slug, ${nameRow}
      FROM tournament_disputes d JOIN tournament_matches m ON m.id=d.match_id JOIN tournaments t ON t.id=m.tournament_id JOIN users u ON u.id=d.user_id WHERE d.status='open' ORDER BY d.created_at`)).rows;
    res.json({
      items: rows.map((t) => ({ slug: t.slug, title: t.title, game: t.game_slug, status: t.status, startsAt: t.starts_at, capacity: t.capacity, entrants: t.entrants, roundHours: t.round_hours })),
      disputes: disputes.map((d) => ({ id: d.dispute_id, tournament: d.slug, matchId: Number(d.match_id), round: d.round, slot: d.slot, aScore: d.a_score, bScore: d.b_score, aWon: d.a_won, by: displayName(d), reason: d.reason, createdAt: d.created_at })),
    });
  });

  r.post('/admin/tournaments', async (req, res) => {
    const actor = admin(req);
    const b = parse(z.object({
      slug: SLUG, title: z.string().trim().min(3).max(80), description: z.string().max(2000).default(''), game: z.string().regex(/^[a-z0-9-]{2,60}$/), variant: z.string().regex(/^[a-z0-9-]{1,32}$/).optional(),
      capacity: z.union([z.literal(4), z.literal(8), z.literal(16), z.literal(32), z.literal(64)]), registrationOpens: isoTime, startsAt: isoTime, roundHours: z.number().int().min(1).max(168),
      rewardItem: z.string().regex(/^[a-z0-9-]{2,40}$/).nullable().default(null), reason,
    }), req.body);
    const g = (await db.query<{ id: string; variants: string[]; default_variant: string; capabilities: string[] }>("SELECT id, variants, default_variant, capabilities FROM games WHERE slug=$1 AND status='published'", [b.game])).rows[0];
    if (!g) throw badRequest('Unknown game');
    const variant = b.variant ?? g.default_variant;
    if (!g.variants.includes(variant)) throw badRequest('Unknown variant');
    if (!g.capabilities.includes('score')) throw badRequest('Tournaments need a game with ranked scores');
    if (Date.parse(b.startsAt) <= Date.parse(b.registrationOpens)) throw badRequest('Registration must open before the start');
    if (b.rewardItem && !(await db.query("SELECT 1 FROM cosmetic_items WHERE id=$1 AND source='tournament'", [b.rewardItem])).rowCount) throw badRequest('Rewards must be tournament items');
    await withTx(db, async (tx) => {
      const ins = await tx.query('INSERT INTO tournaments(slug,title,description,game_id,variant,capacity,registration_opens,starts_at,round_hours,reward_item,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (slug) DO NOTHING',
        [b.slug, b.title, b.description, g.id, variant, b.capacity, b.registrationOpens, b.startsAt, b.roundHours, b.rewardItem, actor.id]);
      if (!ins.rowCount) throw conflict('A tournament with that address already exists');
      await audit(tx, actor.id, 'tournament.create', `tournament:${b.slug}`, { game: b.game, capacity: b.capacity, reason: b.reason });
    });
    res.status(201).json({ slug: b.slug });
  });

  r.post('/admin/tournaments/:slug/cancel', async (req, res) => {
    const actor = admin(req);
    const b = parse(z.object({ reason }), req.body);
    await withTx(db, async (tx) => {
      const t = (await tx.query<TRow>(`${T_SELECT} AND t.slug=$1 FOR UPDATE OF t`, [req.params.slug])).rows[0];
      if (!t) throw notFound('Tournament');
      if (t.status === 'finished' || t.status === 'cancelled') throw conflict(`The tournament is already ${t.status}`);
      await tx.query("UPDATE tournaments SET status='cancelled' WHERE id=$1", [t.id]);
      for (const e of (await tx.query<{ user_id: string }>('SELECT user_id FROM tournament_entries WHERE tournament_id=$1', [t.id])).rows) {
        await notify(tx, e.user_id, { kind: 'tournament', title: `${t.title} was cancelled`, body: b.reason, link: `/tournaments/${t.slug}`, dedupeKey: `trn:${t.id}:cancel:${e.user_id}` });
      }
      await audit(tx, actor.id, 'tournament.cancel', `tournament:${t.slug}`, { reason: b.reason });
    });
    res.json({ ok: true });
  });

  /** Resolve a dispute. Upholding can swap the match winner while the next round hasn't been decided. */
  r.post('/admin/tournament-disputes/:id/resolve', async (req, res) => {
    const actor = admin(req);
    const b = parse(z.object({ outcome: z.enum(['upheld', 'rejected']), swapWinner: z.boolean().default(false), resolution: z.string().trim().min(3).max(500), reason }), req.body);
    await withTx(db, async (tx) => {
      const d = (await tx.query(`SELECT d.*, m.tournament_id, m.round, m.slot, m.a, m.b, m.winner, t.slug, t.rounds, t.reward_item, t.title FROM tournament_disputes d JOIN tournament_matches m ON m.id=d.match_id JOIN tournaments t ON t.id=m.tournament_id WHERE d.id=$1 FOR UPDATE OF d, m, t`, [req.params.id])).rows[0];
      if (!d) throw notFound('Dispute');
      if (d.status !== 'open') throw conflict('Already resolved');
      if (b.outcome === 'upheld' && b.swapWinner) {
        if (!d.b) throw conflict('There is no other player to put through');
        const newWinner = d.winner === d.a ? d.b : d.a;
        if (d.round < d.rounds) {
          const next = (await tx.query('SELECT id, a, b, winner FROM tournament_matches WHERE tournament_id=$1 AND round=$2 AND slot=$3 FOR UPDATE', [d.tournament_id, d.round + 1, Math.floor(d.slot / 2)])).rows[0];
          if (next?.winner) throw conflict('The next round has already been decided');
          if (next) await tx.query(`UPDATE tournament_matches SET ${d.slot % 2 === 0 ? 'a' : 'b'}=$2 WHERE id=$1`, [next.id, newWinner]);
        } else {
          await tx.query('UPDATE tournaments SET champion=$2 WHERE id=$1', [d.tournament_id, newWinner]);
          if (d.reward_item) await grantItem(tx, newWinner, d.reward_item, `tournament:${d.slug}`);
        }
        await tx.query("UPDATE tournament_matches SET winner=$2, decided_by='admin', decided_at=now() WHERE id=$1", [d.match_id, newWinner]);
      }
      await tx.query('UPDATE tournament_disputes SET status=$2, resolution=$3, resolved_by=$4, resolved_at=now() WHERE id=$1', [d.id, b.outcome, b.resolution, actor.id]);
      await notify(tx, d.user_id, { kind: 'tournament', title: `Your ${d.title} dispute was ${b.outcome}`, body: b.resolution, link: `/tournaments/${d.slug}`, dedupeKey: `trn-dispute:${d.id}` });
      await audit(tx, actor.id, 'tournament.dispute.resolve', `tournament:${d.slug}`, { dispute: d.id, outcome: b.outcome, swapWinner: b.swapWinner, reason: b.reason });
    });
    res.json({ ok: true });
  });

  return r;
}
