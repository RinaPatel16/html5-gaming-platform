import { Router, type Request, type Response } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import { createSession, requirePlayer, requireUser, setSessionCookie } from '../auth';
import { config } from '../config';
import { withTx } from '../db';
import { ApiError, badRequest, forbidden, notFound, parse, rateLimit } from '../http';
import { hashPassword, verifyPassword } from '../security';
import { sha256 } from '../services/totp';
import { screenText } from '../services/moderation';
import { ageBand } from './auth';
import { AVATARS } from './me';

type Db = pg.Pool | pg.PoolClient;
export const FAMILY_COOKIE = 'h5_family';
export const FAMILY_LIMITS = { profiles: 6, devices: 10, pinTries: 5, lockMinutes: 15, handoffMinutes: 10 } as const;
/** An unfinished run counts this long at most towards today's time, so a closed tab doesn't eat the allowance. */
const OPEN_RUN_CAP_MS = 20 * 60_000;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = (n: number) => Array.from(randomBytes(n), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');

/** Minutes a profile played today, in its own time zone. */
export async function minutesToday(db: Db, userId: string, tz: string) {
  const r = await db.query<{ ms: string | null }>(`SELECT sum(CASE WHEN s.finished_at IS NOT NULL THEN COALESCE(s.duration_ms, 0) ELSE LEAST(extract(epoch FROM now() - s.started_at) * 1000, $3) END) AS ms
    FROM game_sessions s WHERE s.user_id=$1 AND s.started_at >= (date_trunc('day', now() AT TIME ZONE $2) AT TIME ZONE $2)`, [userId, tz, OPEN_RUN_CAP_MS]);
  return Math.floor(Number(r.rows[0]?.ms ?? 0) / 60_000);
}

interface Settings { daily_minutes: number; bedtime_start: number | null; bedtime_end: number | null; timezone: string; picks_only: boolean }
const inBedtime = (hour: number, s: Settings) => {
  if (s.bedtime_start === null || s.bedtime_end === null || s.bedtime_start === s.bedtime_end) return false;
  return s.bedtime_start < s.bedtime_end ? hour >= s.bedtime_start && hour < s.bedtime_end : hour >= s.bedtime_start || hour < s.bedtime_end;
};

/**
 * Parent time settings for a child profile (UX-008): bedtime, a daily allowance and "family picks only".
 * Returns null when play is allowed, otherwise a kind message for the child. Not a child profile: always null.
 */
export async function familyGate(db: Db, user: { id: string; managedBy?: string | null }, gameId?: string): Promise<string | null> {
  if (!user.managedBy) return null;
  const s = (await db.query<Settings & { hour: number }>(`SELECT f.*, extract(hour FROM now() AT TIME ZONE f.timezone)::int AS hour FROM family_settings f WHERE f.user_id=$1`, [user.id])).rows[0];
  if (!s) return null;
  if (inBedtime(s.hour, s)) return `It's past bedtime. Games open again at ${String(s.bedtime_end).padStart(2, '0')}:00.`;
  if (s.daily_minutes > 0 && (await minutesToday(db, user.id, s.timezone)) >= s.daily_minutes) return `That's all your game time for today (${s.daily_minutes} minutes). See you tomorrow!`;
  if (gameId && s.picks_only && !(await db.query('SELECT 1 FROM family_picks WHERE parent_id=$1 AND game_id=$2', [user.managedBy, gameId])).rowCount) return 'Your grown-up picked the games for this profile. Choose one from your family picks.';
  return null;
}

export function assertFamilyGate(msg: string | null) {
  if (msg) throw new ApiError(403, 'family_limit', msg);
}

/**
 * Family profiles (UX-008), shared family devices (PLY-027) and QR handoff (PLY-028).
 * Parents are adult accounts. Child profiles have no email, password or public name; they can't use friends, forums,
 * groups, media or quick match (all of those need a full account), and can only join their own family's rooms.
 */
export function familyRoutes(db: pg.Pool) {
  const r = Router();
  const audit = (tx: Db, actor: string, action: string, target: string, details: object = {}) =>
    tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)', [actor, action, target, details]);
  const requireParent = async (req: Request) => {
    const u = requirePlayer(req);
    const band = (await db.query<{ age_band: string | null }>('SELECT age_band FROM users WHERE id=$1', [u.id])).rows[0]?.age_band;
    if (band !== '18+') throw forbidden('Family profiles are managed by an adult account (18 or over).');
    return u;
  };
  const childOf = async (tx: Db, parentId: string, id: string) => {
    const c = (await tx.query('SELECT id, display_name, avatar, age_band FROM users WHERE id=$1 AND managed_by=$2 AND deleted_at IS NULL', [id, parentId])).rows[0];
    if (!c) throw notFound('Profile');
    return c;
  };
  const deviceOf = async (req: Request) => {
    const t = (req.cookies as Record<string, string> | undefined)?.[FAMILY_COOKIE];
    if (!t || t.length > 100) return null;
    return (await db.query<{ id: string; parent_id: string; label: string }>('SELECT id, parent_id, label FROM family_devices WHERE token_hash=$1 AND revoked_at IS NULL', [sha256(t)])).rows[0] ?? null;
  };
  const switchTo = async (req: Request, res: Response, userId: string, kind: 'guest' | 'player') => {
    // The old profile's session ends: nobody can step back into it from this browser without the device or a PIN.
    if (req.user) await db.query('UPDATE user_sessions SET revoked_at=now() WHERE id=$1', [req.user.sessionId]);
    const s = await createSession(db, userId, kind, req.header('user-agent'));
    setSessionCookie(res, s.token, s.expires);
    return s.token;
  };

  /* ---------- Parent hub ---------- */

  r.get('/family', async (req, res) => {
    const u = await requireParent(req);
    const kids = (await db.query(`SELECT u.id, u.display_name, u.avatar, u.age_band, u.show_on_leaderboards, f.daily_minutes, f.bedtime_start, f.bedtime_end, f.timezone, f.picks_only
      FROM users u JOIN family_settings f ON f.user_id=u.id WHERE u.managed_by=$1 AND u.deleted_at IS NULL ORDER BY u.created_at`, [u.id])).rows;
    const profiles = [];
    for (const k of kids) {
      const week = (await db.query(`SELECT g.slug, g.title, (sum(COALESCE(s.duration_ms, 0)) / 60000)::int AS minutes FROM game_sessions s JOIN games g ON g.id=s.game_id
        WHERE s.user_id=$1 AND s.started_at > now() - interval '7 days' GROUP BY g.slug, g.title ORDER BY minutes DESC LIMIT 10`, [k.id])).rows;
      profiles.push({ id: k.id, name: k.display_name, avatar: k.avatar, ageBand: k.age_band, showOnLeaderboards: k.show_on_leaderboards, todayMinutes: await minutesToday(db, k.id, k.timezone),
        settings: { dailyMinutes: k.daily_minutes, bedtimeStart: k.bedtime_start, bedtimeEnd: k.bedtime_end, timezone: k.timezone, picksOnly: k.picks_only }, week });
    }
    const picks = (await db.query('SELECT g.slug, g.title FROM family_picks p JOIN games g ON g.id=p.game_id WHERE p.parent_id=$1 ORDER BY p.created_at', [u.id])).rows;
    const devices = (await db.query('SELECT id, label, created_at, last_used_at FROM family_devices WHERE parent_id=$1 AND revoked_at IS NULL ORDER BY created_at', [u.id])).rows;
    const pin = (await db.query<{ set: boolean }>('SELECT family_pin_hash IS NOT NULL AS set FROM users WHERE id=$1', [u.id])).rows[0]!.set;
    const here = await deviceOf(req);
    res.json({ profiles, picks, pinSet: pin, devices: devices.map((d) => ({ id: d.id, label: d.label, createdAt: d.created_at, lastUsedAt: d.last_used_at, thisDevice: here?.id === d.id })), limits: FAMILY_LIMITS, avatars: AVATARS });
  });

  const settingsBody = z.object({
    dailyMinutes: z.number().int().min(0).max(600).optional(),
    bedtimeStart: z.number().int().min(0).max(23).nullable().optional(),
    bedtimeEnd: z.number().int().min(0).max(23).nullable().optional(),
    timezone: z.string().min(1).max(64).optional(),
    picksOnly: z.boolean().optional(),
  });
  const checkTz = async (tz?: string) => { if (tz && !(await db.query('SELECT 1 FROM pg_timezone_names WHERE name=$1', [tz])).rowCount) throw badRequest('Unknown time zone'); };

  r.post('/family/profiles', rateLimit('family-profile', 20, 60 * 60_000), async (req, res) => {
    const u = await requireParent(req);
    const b = parse(settingsBody.extend({ name: z.string().trim().min(1).max(20), avatar: z.enum(AVATARS).default('star'), birthYear: z.number().int().min(new Date().getUTCFullYear() - 17).max(new Date().getUTCFullYear()) }), req.body);
    if (screenText(b.name, { under16: false }).hold) throw badRequest('Please choose a different name (first names or nicknames work best).');
    await checkTz(b.timezone);
    const band = ageBand(b.birthYear);
    const id = await withTx(db, async (tx) => {
      const n = (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM users WHERE managed_by=$1 AND deleted_at IS NULL', [u.id])).rows[0]!.n;
      if (n >= FAMILY_LIMITS.profiles) throw new ApiError(409, 'conflict', `A family can have up to ${FAMILY_LIMITS.profiles} child profiles`);
      // Child-safe defaults: hidden from boards and presence, no friend requests, no activity sharing.
      const c = (await tx.query<{ id: string }>(`INSERT INTO users(kind,display_name,avatar,age_band,managed_by,show_on_leaderboards,presence,friend_requests,share_activity,personalised)
        VALUES ('guest',$1,$2,$3,$4,false,'nobody','nobody',false,false) RETURNING id`, [b.name, b.avatar, band, u.id])).rows[0]!;
      await tx.query('INSERT INTO family_settings(user_id,daily_minutes,bedtime_start,bedtime_end,timezone,picks_only) VALUES ($1,$2,$3,$4,$5,$6)',
        [c.id, b.dailyMinutes ?? 60, b.bedtimeStart === undefined ? 20 : b.bedtimeStart, b.bedtimeEnd === undefined ? 7 : b.bedtimeEnd, b.timezone ?? 'UTC', b.picksOnly ?? false]);
      await audit(tx, u.id, 'family.profile_create', `user:${c.id}`, { ageBand: band });
      return c.id;
    });
    res.status(201).json({ id });
  });

  r.patch('/family/profiles/:id', async (req, res) => {
    const u = await requireParent(req);
    const id = parse(z.string().uuid(), req.params.id);
    const b = parse(settingsBody.extend({ name: z.string().trim().min(1).max(20).optional(), avatar: z.enum(AVATARS).optional(), showOnLeaderboards: z.boolean().optional() }), req.body);
    if (b.name && screenText(b.name, { under16: false }).hold) throw badRequest('Please choose a different name.');
    await checkTz(b.timezone);
    await withTx(db, async (tx) => {
      await childOf(tx, u.id, id);
      await tx.query('UPDATE users SET display_name=COALESCE($2,display_name), avatar=COALESCE($3,avatar), show_on_leaderboards=COALESCE($4,show_on_leaderboards) WHERE id=$1', [id, b.name ?? null, b.avatar ?? null, b.showOnLeaderboards ?? null]);
      await tx.query(`UPDATE family_settings SET daily_minutes=COALESCE($2,daily_minutes), timezone=COALESCE($3,timezone), picks_only=COALESCE($4,picks_only),
          bedtime_start=CASE WHEN $5 THEN $6 ELSE bedtime_start END, bedtime_end=CASE WHEN $7 THEN $8 ELSE bedtime_end END, updated_at=now() WHERE user_id=$1`,
        [id, b.dailyMinutes ?? null, b.timezone ?? null, b.picksOnly ?? null, b.bedtimeStart !== undefined, b.bedtimeStart ?? null, b.bedtimeEnd !== undefined, b.bedtimeEnd ?? null]);
      await audit(tx, u.id, 'family.profile_update', `user:${id}`, { fields: Object.keys(b) });
    });
    res.json({ ok: true });
  });

  /** Removing a child profile deletes its progress and signs it out everywhere. */
  r.delete('/family/profiles/:id', async (req, res) => {
    const u = await requireParent(req);
    const id = parse(z.string().uuid(), req.params.id);
    await withTx(db, async (tx) => {
      await childOf(tx, u.id, id);
      for (const t of ['favourites', 'recent_plays', 'saves', 'save_active_slot', 'notifications', 'analytics_events', 'experiment_assignments', 'user_items', 'season_points', 'season_claims', 'family_settings']) await tx.query(`DELETE FROM ${t} WHERE user_id=$1`, [id]);
      await tx.query('UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [id]);
      await tx.query('UPDATE users SET display_name=NULL, deleted_at=now() WHERE id=$1', [id]);
      await audit(tx, u.id, 'family.profile_delete', `user:${id}`);
    });
    res.status(204).end();
  });

  r.put('/family/picks/:slug', async (req, res) => {
    const u = await requireParent(req);
    const b = parse(z.object({ pick: z.boolean() }), req.body);
    const g = (await db.query("SELECT id FROM games WHERE slug=$1 AND status='published'", [req.params.slug])).rows[0];
    if (!g) throw notFound('Game');
    if (b.pick) await db.query('INSERT INTO family_picks(parent_id,game_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [u.id, g.id]);
    else await db.query('DELETE FROM family_picks WHERE parent_id=$1 AND game_id=$2', [u.id, g.id]);
    res.json({ picked: b.pick });
  });

  r.put('/family/pin', rateLimit('family-pin-set', 10, 60 * 60_000), async (req, res) => {
    const u = await requireParent(req);
    const b = parse(z.object({ pin: z.string().regex(/^\d{4,8}$/, 'Use 4 to 8 digits'), password: z.string().min(1).max(200) }), req.body);
    const row = (await db.query('SELECT password_hash FROM users WHERE id=$1', [u.id])).rows[0];
    if (!(await verifyPassword(b.password, row?.password_hash ?? null))) throw badRequest('Password is incorrect');
    await db.query('UPDATE users SET family_pin_hash=$2, family_pin_failures=0, family_pin_locked_until=NULL WHERE id=$1', [u.id, await hashPassword(b.pin)]);
    await audit(db, u.id, 'family.pin_set', `user:${u.id}`);
    res.json({ ok: true });
  });

  /* ---------- Shared family devices (PLY-027) ---------- */

  r.post('/family/devices', rateLimit('family-device', 10, 60 * 60_000), async (req, res) => {
    const u = await requireParent(req);
    const b = parse(z.object({ label: z.string().trim().min(1).max(40).default('Family device') }), req.body);
    const pin = (await db.query<{ set: boolean }>('SELECT family_pin_hash IS NOT NULL AS set FROM users WHERE id=$1', [u.id])).rows[0]!.set;
    if (!pin) throw badRequest('Set a parent PIN first, so children can’t switch back into your account.');
    const token = randomBytes(32).toString('base64url');
    await withTx(db, async (tx) => {
      const n = (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM family_devices WHERE parent_id=$1 AND revoked_at IS NULL', [u.id])).rows[0]!.n;
      if (n >= FAMILY_LIMITS.devices) throw new ApiError(409, 'conflict', `Up to ${FAMILY_LIMITS.devices} family devices. Remove one first.`);
      await tx.query('INSERT INTO family_devices(parent_id,token_hash,label) VALUES ($1,$2,$3)', [u.id, sha256(token), b.label]);
      await audit(tx, u.id, 'family.device_add', `user:${u.id}`, { label: b.label });
    });
    res.cookie(FAMILY_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: config.isProd, maxAge: 365 * 86400_000, path: '/' });
    res.status(201).json({ ok: true });
  });

  r.delete('/family/devices/:id', async (req, res) => {
    const u = await requireParent(req);
    const id = parse(z.string().uuid(), req.params.id);
    const up = await db.query('UPDATE family_devices SET revoked_at=now() WHERE id=$1 AND parent_id=$2 AND revoked_at IS NULL', [id, u.id]);
    if (!up.rowCount) throw notFound('Device');
    await audit(db, u.id, 'family.device_remove', `user:${u.id}`, { device: id });
    res.status(204).end();
  });

  /** "Who's playing?" on a family device: the parent and child profiles, names and avatars only. */
  r.get('/family/device', rateLimit('family-device-view', 120, 60_000), async (req, res) => {
    const d = await deviceOf(req);
    if (!d) throw notFound('Family device');
    const rows = (await db.query(`SELECT id, display_name, avatar, (id=$1) AS parent FROM users WHERE (id=$1 OR managed_by=$1) AND deleted_at IS NULL ORDER BY (id=$1) DESC, created_at`, [d.parent_id])).rows;
    res.json({ label: d.label, profiles: rows.map((p) => ({ id: p.id, name: p.display_name ?? 'Grown-up', avatar: p.avatar, parent: p.parent, current: p.id === req.user?.id })) });
  });

  r.post('/family/switch', rateLimit('family-switch', 30, 60_000), async (req, res) => {
    const b = parse(z.object({ profileId: z.string().uuid(), pin: z.string().regex(/^\d{4,8}$/).optional() }), req.body);
    const d = await deviceOf(req);
    if (!d) throw forbidden('This browser is not a family device. Ask a parent to add it in Family settings.');
    if (b.profileId === d.parent_id) {
      // Back to the grown-up: the parent PIN, with a lock after repeated wrong tries.
      const p = (await db.query('SELECT id, family_pin_hash, family_pin_failures, family_pin_locked_until FROM users WHERE id=$1 AND deleted_at IS NULL', [d.parent_id])).rows[0];
      if (!p?.family_pin_hash) throw forbidden('Sign in with your password.');
      if (p.family_pin_locked_until && new Date(p.family_pin_locked_until) > new Date()) throw new ApiError(429, 'locked', 'Too many wrong PINs. Try again in a few minutes, or sign in with your password.');
      if (!b.pin || !(await verifyPassword(b.pin, p.family_pin_hash))) {
        await db.query(`UPDATE users SET family_pin_locked_until=CASE WHEN family_pin_failures+1 >= $2 THEN now() + make_interval(mins => $3) ELSE NULL END,
          family_pin_failures=CASE WHEN family_pin_failures+1 >= $2 THEN 0 ELSE family_pin_failures+1 END WHERE id=$1`, [p.id, FAMILY_LIMITS.pinTries, FAMILY_LIMITS.lockMinutes]);
        throw new ApiError(401, 'unauthorized', 'That PIN is not right.');
      }
      await db.query('UPDATE users SET family_pin_failures=0 WHERE id=$1', [p.id]);
      await db.query('UPDATE family_devices SET last_used_at=now() WHERE id=$1', [d.id]);
      res.json({ token: await switchTo(req, res, p.id, 'player'), profile: 'parent' });
      return;
    }
    const c = (await db.query('SELECT id FROM users WHERE id=$1 AND managed_by=$2 AND deleted_at IS NULL', [b.profileId, d.parent_id])).rows[0];
    if (!c) throw notFound('Profile');
    await db.query('UPDATE family_devices SET last_used_at=now() WHERE id=$1', [d.id]);
    res.json({ token: await switchTo(req, res, c.id, 'guest'), profile: 'child' });
  });

  /** A child profile's own view of its limits, so the portal can show time left. */
  r.get('/me/family-limits', async (req, res) => {
    const u = requireUser(req);
    if (!u.managedBy) { res.json({ managed: false }); return; }
    const s = (await db.query<Settings>('SELECT * FROM family_settings WHERE user_id=$1', [u.id])).rows[0];
    if (!s) { res.json({ managed: true }); return; }
    const used = await minutesToday(db, u.id, s.timezone);
    const picks = (await db.query('SELECT g.slug, g.title FROM family_picks p JOIN games g ON g.id=p.game_id WHERE p.parent_id=$1 ORDER BY g.title', [u.managedBy])).rows;
    res.json({ managed: true, dailyMinutes: s.daily_minutes, usedMinutes: used, minutesLeft: s.daily_minutes > 0 ? Math.max(0, s.daily_minutes - used) : null, bedtimeStart: s.bedtime_start, bedtimeEnd: s.bedtime_end, picksOnly: s.picks_only, picks, blocked: await familyGate(db, u) });
  });

  /* ---------- QR handoff and level deep links (PLY-028) ---------- */

  r.post('/handoffs', rateLimit('handoff', 20, 60 * 60_000), async (req, res) => {
    const u = requireUser(req);
    if (u.managedBy) throw forbidden('Ask your grown-up to set up this device as a family device instead.');
    const b = parse(z.object({ game: z.string().regex(/^[a-z0-9-]{2,60}$/), level: z.number().int().min(1).max(1000).optional() }), req.body);
    const g = (await db.query("SELECT id, capabilities FROM games WHERE slug=$1 AND status='published'", [b.game])).rows[0];
    if (!g) throw notFound('Game');
    const level = b.level && (g.capabilities as string[]).includes('levels') ? b.level : null;
    let code = '';
    for (let i = 0; i < 5 && !code; i++) {
      const c = newCode(8);
      const ins = await db.query(`INSERT INTO handoffs(code,user_id,game_id,level,expires_at) VALUES ($1,$2,$3,$4, now() + make_interval(mins => $5)) ON CONFLICT DO NOTHING`, [c, u.id, g.id, level, FAMILY_LIMITS.handoffMinutes]);
      if (ins.rowCount) code = c;
    }
    res.status(201).json({ code, path: `/handoff/${code}`, expiresInMinutes: FAMILY_LIMITS.handoffMinutes, guest: u.kind === 'guest' });
  });

  /**
   * Redeem a handoff on the new device (one use, ten minutes). A guest's progress moves with the code only to a browser
   * with no session (the code is the guest's only key). A player's never does: the new device signs in normally.
   */
  r.post('/handoffs/:code/redeem', rateLimit('handoff-redeem', 20, 60_000), async (req, res) => {
    const c = parse(z.string().trim().toUpperCase().regex(/^[A-Z2-9]{8}$/), req.params.code);
    const out = await withTx(db, async (tx) => {
      const h = (await tx.query(`SELECT h.*, g.slug, u.kind AS ukind FROM handoffs h JOIN games g ON g.id=h.game_id JOIN users u ON u.id=h.user_id
        WHERE h.code=$1 AND h.redeemed_at IS NULL AND h.expires_at > now() AND u.deleted_at IS NULL FOR UPDATE OF h`, [c])).rows[0];
      if (!h) throw notFound('Handoff code');
      await tx.query('UPDATE handoffs SET redeemed_at=now() WHERE code=$1', [c]);
      return h;
    });
    const target = `/game/${out.slug}${out.level ? `?level=${out.level}` : ''}`;
    if (req.user?.id === out.user_id) { res.json({ target, signedIn: 'same' }); return; }
    if (out.ukind === 'guest' && !req.user) {
      const s = await createSession(db, out.user_id, 'guest', req.header('user-agent'));
      setSessionCookie(res, s.token, s.expires);
      res.json({ target, signedIn: 'guest', token: s.token });
      return;
    }
    res.json({ target, signedIn: out.ukind === 'player' ? 'sign-in-needed' : 'other' });
  });

  return r;
}
