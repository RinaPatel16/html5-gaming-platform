import { recordReferral } from '../services/engagement';
import { Router, type Request, type Response } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { SESSION_COOKIE, createSession, requirePlayer, requireUser, setSessionCookie } from '../auth';
import { withTx } from '../db';
import { ApiError, badRequest, conflict, parse, rateLimit, unauthorized } from '../http';
import { createHash, randomBytes } from 'node:crypto';
import { config } from '../config';
import { hashPassword, verifyPassword } from '../security';
import { sendMail } from '../services/mailer';
import { captureError } from '../logger';
import { mergeGuestInto } from '../services/merge';
import { openSecret, verifyTotp } from '../services/totp';

const email = z.string().trim().toLowerCase().email().max(254);
const password = z.string().min(10, 'Use at least 10 characters').max(200);
const username = z.string().trim().regex(/^[A-Za-z0-9_]{3,20}$/, '3–20 letters, numbers or underscores');
/**
 * Age gate (USR-017). We ask for the year of birth only, keep just an age band, and assume the younger age
 * when the birthday may not have happened yet. Under-13s can keep playing as guests (no personal data).
 */
/** A guest session whose progress may move into an account. Child profiles (UX-008) never merge. */
const mergeableGuest = (req: Request) => (req.user?.kind === 'guest' && !req.user.managedBy ? req.user.id : null);

export function ageBand(birthYear: number, now = new Date()): 'under-13' | '13-15' | '16-17' | '18+' {
  const youngest = now.getUTCFullYear() - birthYear - 1;
  if (youngest < config.minimumAge) return 'under-13';
  if (youngest < 16) return '13-15';
  if (youngest < 18) return '16-17';
  return '18+';
}
const AGE_GATE_COOKIE = 'h5_age_gate';

/** Sends a single-use email verification link (USR-023). */
export async function sendVerification(db: pg.Pool, userId: string, to: string, name: string | null) {
  const token = randomBytes(32).toString('base64url');
  await db.query("UPDATE email_verifications SET used_at=now() WHERE user_id=$1 AND used_at IS NULL", [userId]);
  await db.query(`INSERT INTO email_verifications(token_hash,user_id,email,expires_at) VALUES ($1,$2,$3, now() + ($4 || ' hours')::interval)`, [sha256(token), userId, to, String(config.emailVerifyHours)]);
  await sendMail(db, {
    to, template: 'verify_email', secrets: [token], subject: `Confirm your email for ${config.brandName}`,
    text: `Hi ${name ?? 'there'},\n\nPlease confirm this is your email address by opening this link within ${config.emailVerifyHours} hours:\n\n${config.webOrigin}/verify-email?token=${token}\n\nIf you didn't create a ${config.brandName} account, ignore this email and no account will be linked to you.\n`,
  });
}

const RESERVED = new Set(['admin', 'administrator', 'support', 'moderator', 'staff', 'official', 'system', 'root', 'h5', 'help']);

export function authRoutes(db: pg.Pool) {
  const r = Router();
  const authLimit = rateLimit('auth', 20, 60_000);

  /** Guest play: creates a persisted guest profile. No personal data collected. */
  r.post('/guest', rateLimit('guest', 30, 60_000), async (req, res) => {
    if (req.user) { res.json({ user: publicUser(req.user) }); return; }
    const u = await db.query<{ id: string }>("INSERT INTO users(kind) VALUES ('guest') RETURNING id");
    const id = u.rows[0]!.id;
    const s = await createSession(db, id, 'guest', req.header('user-agent'));
    setSessionCookie(res, s.token, s.expires);
    res.status(201).json({ user: { id, kind: 'guest', role: 'player', username: null, displayName: null }, token: s.token });
  });

  /** Register. If the caller is a guest, the guest profile is upgraded in place so progress is kept. */
  r.post('/register', authLimit, async (req, res) => {
    const body = parse(z.object({ email, password, username, displayName: z.string().trim().min(1).max(40).optional(), ref: z.string().max(20).optional(),
      birthYear: z.number().int().min(1900).max(new Date().getUTCFullYear()) }), req.body);
    if (req.cookies?.[AGE_GATE_COOKIE]) throw new ApiError(403, 'too_young', `You need to be ${config.minimumAge} or older to create an account. You can keep playing as a guest.`);
    const band = ageBand(body.birthYear);
    if (band === 'under-13') {
      // Neutral age screen: remember the answer for a day so it can't simply be retried with another year.
      res.cookie(AGE_GATE_COOKIE, '1', { httpOnly: true, sameSite: 'lax', secure: config.isProd, maxAge: 86400_000, path: '/' });
      throw new ApiError(403, 'too_young', `You need to be ${config.minimumAge} or older to create an account. You can keep playing as a guest: no account or personal details needed.`);
    }
    if (RESERVED.has(body.username.toLowerCase())) throw badRequest('That username is not available');
    const hash = await hashPassword(body.password);
    try {
      const out = await withTx(db, async (tx) => {
        let id: string;
        if (mergeableGuest(req)) {
          id = req.user!.id;
          await tx.query("UPDATE users SET kind='player', email=$2, username=$3, display_name=$4, password_hash=$5 WHERE id=$1", [id, body.email, body.username, body.displayName ?? body.username, hash]);
          await tx.query('UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [id]);
        } else {
          const u = await tx.query<{ id: string }>("INSERT INTO users(kind,email,username,display_name,password_hash) VALUES ('player',$1,$2,$3,$4) RETURNING id", [body.email, body.username, body.displayName ?? body.username, hash]);
          id = u.rows[0]!.id;
        }
        // Under-16s are private on public boards by default (they can change it).
        // Under-16s are also hidden from presence and reachable only by a friend code they choose to share (SOC-021).
        await tx.query("UPDATE users SET age_band=$2, show_on_leaderboards=$3, presence=CASE WHEN $2='13-15' THEN 'nobody' ELSE presence END, friend_requests=CASE WHEN $2='13-15' THEN 'code-only' ELSE friend_requests END, share_activity=($2 <> '13-15') WHERE id=$1", [id, band, band !== '13-15']);
        await recordReferral(tx, id, body.ref); // GAM-010: invites only count for new accounts
        const s = await createSession(tx, id, 'player', req.header('user-agent'));
        return { id, s };
      });
      setSessionCookie(res, out.s.token, out.s.expires);
      await sendVerification(db, out.id, body.email, body.displayName ?? body.username).catch((e) => captureError(e, { task: 'verify-email' }));
      res.status(201).json({ user: { id: out.id, kind: 'player', role: 'player', username: body.username, displayName: body.displayName ?? body.username }, token: out.s.token, keptGuestProgress: !!mergeableGuest(req) });
    } catch (e) {
      // Same message for email or username clash to limit account enumeration.
      if ((e as { code?: string }).code === '23505') throw conflict('An account with those details already exists. Try signing in instead.');
      throw e;
    }
  });

  /**
   * Login. If the caller is currently a guest, `guestProgress` decides what happens to it:
   *  - 'merge'   : merge guest progress into the account (no overwrite of better account data)
   *  - 'discard' : leave the guest profile behind
   */
  r.post('/login', authLimit, async (req, res) => {
    const body = parse(z.object({ email, password: z.string().min(1).max(200), guestProgress: z.enum(['merge', 'discard']).default('merge') }), req.body);
    const u = await db.query('SELECT id, kind, role, username, display_name, password_hash, mfa_enabled_at, suspended_at, suspended_until, suspend_reason FROM users WHERE email=$1 AND deleted_at IS NULL', [body.email]);
    const row = u.rows[0];
    const ok = await verifyPassword(body.password, row?.password_hash ?? null);
    if (!row || !ok) throw unauthorized('Email or password is incorrect');
    // Suspension is checked only after the password, so it reveals nothing to someone who does not know it.
    if (row.suspended_at && (!row.suspended_until || new Date(row.suspended_until) > new Date())) {
      throw new ApiError(403, 'suspended', `This account is suspended${row.suspended_until ? ` until ${new Date(row.suspended_until).toUTCString()}` : ''}. Reason: ${row.suspend_reason ?? 'not given'}. To appeal, contact support.`);
    }
    if (row.mfa_enabled_at) {
      // Two-step sign-in (USR-013): the password was right; now ask for a code. Nothing is signed in yet.
      const challenge = randomBytes(32).toString('base64url');
      await db.query("INSERT INTO mfa_challenges(token_hash,user_id,guest_id,guest_progress,expires_at) VALUES ($1,$2,$3,$4, now() + interval '5 minutes')",
        [sha256(challenge), row.id, mergeableGuest(req), body.guestProgress]);
      res.json({ mfaRequired: true, challenge });
      return;
    }
    res.json(await completeLogin(req, res, row, body.guestProgress === 'merge' ? mergeableGuest(req) : null));
  });

  /** Second step of sign-in: a 6-digit authenticator code or a one-time recovery code. Five tries per challenge. */
  r.post('/login/mfa', authLimit, async (req, res) => {
    const body = parse(z.object({ challenge: z.string().min(20).max(100), code: z.string().trim().max(20) }), req.body);
    const out = await withTx(db, async (tx) => {
      const c = await tx.query('SELECT * FROM mfa_challenges WHERE token_hash=$1 AND expires_at > now() FOR UPDATE', [sha256(body.challenge)]);
      const ch = c.rows[0];
      if (!ch || ch.attempts >= 5) return { error: 'expired' as const };
      const u = await tx.query('SELECT id, kind, role, username, display_name, mfa_secret, mfa_last_step FROM users WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', [ch.user_id]);
      const user = u.rows[0];
      if (!user?.mfa_secret) return { error: 'expired' as const };
      let ok = false;
      if (/^\d{6}$/.test(body.code)) {
        const step = verifyTotp(openSecret(user.mfa_secret), body.code, user.mfa_last_step === null ? null : Number(user.mfa_last_step));
        if (step !== null) { ok = true; await tx.query('UPDATE users SET mfa_last_step=$2 WHERE id=$1', [user.id, step]); }
      } else {
        const rc = await tx.query('UPDATE mfa_recovery_codes SET used_at=now() WHERE user_id=$1 AND code_hash=$2 AND used_at IS NULL', [user.id, sha256(body.code.toLowerCase())]);
        if (rc.rowCount) { ok = true; await tx.query("INSERT INTO audit_logs(actor_id,action,target) VALUES ($1,'mfa.recovery_code_used',$2)", [user.id, `user:${user.id}`]); }
      }
      if (!ok) { await tx.query('UPDATE mfa_challenges SET attempts=attempts+1 WHERE token_hash=$1', [ch.token_hash]); return { error: 'wrong' as const }; }
      await tx.query('DELETE FROM mfa_challenges WHERE token_hash=$1', [ch.token_hash]);
      return { user, guestId: ch.guest_progress === 'merge' ? ch.guest_id : null };
    });
    if ('error' in out) {
      if (out.error === 'expired') throw badRequest('This sign-in has expired. Please enter your password again.');
      throw unauthorized('That code is not right. Check your authenticator app and try again.');
    }
    res.json(await completeLogin(req, res, out.user, out.guestId));
  });

  async function completeLogin(req: Request, res: Response, row: { id: string; kind: string; role: string; username: string; display_name: string }, mergeGuestId: string | null) {
    let merged = null;
    if (mergeGuestId && mergeGuestId !== row.id) merged = await withTx(db, (tx) => mergeGuestInto(tx, mergeGuestId, row.id));
    const s = await createSession(db, row.id, 'player', req.header('user-agent'));
    setSessionCookie(res, s.token, s.expires);
    return { user: { id: row.id, kind: row.kind, role: row.role, username: row.username, displayName: row.display_name }, token: s.token, merged };
  }

  /** Email verification (USR-023): single-use link. */
  r.post('/verify-email', authLimit, async (req, res) => {
    const { token } = parse(z.object({ token: z.string().min(20).max(100) }), req.body);
    const ok = await withTx(db, async (tx) => {
      const v = await tx.query('SELECT user_id, email FROM email_verifications WHERE token_hash=$1 AND used_at IS NULL AND expires_at > now() FOR UPDATE', [sha256(token)]);
      const row = v.rows[0];
      if (!row) return false;
      await tx.query('UPDATE email_verifications SET used_at=now() WHERE token_hash=$1', [sha256(token)]);
      // Only verify if the account still uses that address.
      const up = await tx.query('UPDATE users SET email_verified_at=now() WHERE id=$1 AND email=$2', [row.user_id, row.email]);
      return !!up.rowCount;
    });
    if (!ok) throw badRequest('This confirmation link is invalid, used or expired. Ask for a new one from your profile.');
    res.status(204).end();
  });

  r.post('/verify-email/resend', rateLimit('verify-resend', 3, 15 * 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const row = (await db.query('SELECT email, display_name, email_verified_at FROM users WHERE id=$1', [u.id])).rows[0];
    if (row.email_verified_at) { res.json({ alreadyVerified: true }); return; }
    const recent = await db.query("SELECT 1 FROM email_verifications WHERE user_id=$1 AND created_at > now() - interval '1 minute'", [u.id]);
    if (!recent.rowCount) await sendVerification(db, u.id, row.email, row.display_name);
    res.status(202).json({ ok: true });
  });

  /**
   * Forgotten password. Always answers 202 with the same body so it can't be used to discover accounts.
   * A single-use token (only its hash is stored) is emailed and expires after config.passwordResetMinutes.
   */
  r.post('/password/forgot', rateLimit('pw-forgot', 5, 15 * 60_000), async (req, res) => {
    const body = parse(z.object({ email }), req.body);
    // Answer first and do the work afterwards, so response time doesn't reveal whether the account exists (review M5).
    res.status(202).json({ ok: true, message: 'If an account uses that email, we have sent a reset link.' });
    const work = async () => {
      const u = await db.query<{ id: string; display_name: string | null }>("SELECT id, display_name FROM users WHERE email=$1 AND kind='player' AND deleted_at IS NULL", [body.email]);
      const row = u.rows[0];
      if (row) {
        const recent = await db.query("SELECT 1 FROM password_resets WHERE user_id=$1 HAVING count(*) FILTER (WHERE created_at > now() - interval '1 minute') > 0 OR count(*) FILTER (WHERE created_at > now() - interval '1 day') >= 5", [row.id]);
        if (!recent.rowCount) {
          const token = randomBytes(32).toString('base64url');
          await db.query("UPDATE password_resets SET used_at=now() WHERE user_id=$1 AND used_at IS NULL", [row.id]);
          await db.query(`INSERT INTO password_resets(user_id, token_hash, expires_at) VALUES ($1,$2, now() + ($3 || ' minutes')::interval)`, [row.id, sha256(token), String(config.passwordResetMinutes)]);
          const link = `${config.webOrigin}/reset-password?token=${token}`;
          await sendMail(db, {
            to: body.email, template: 'password_reset', secrets: [token], subject: `Reset your ${config.brandName} password`,
            text: `Hi ${row.display_name ?? 'there'},\n\nSomeone asked to reset the password for your ${config.brandName} account. If it was you, open this link within ${config.passwordResetMinutes} minutes:\n\n${link}\n\nIf you didn't ask for this, you can ignore this email. Your password won't change.\n`,
          });
        }
      }
    };
    work().catch((e) => captureError(e, { task: 'password-reset' }));
  });

  /** Completes a reset: sets the new password, burns the token and signs out every session. */
  r.post('/password/reset', authLimit, async (req, res) => {
    const body = parse(z.object({ token: z.string().min(20).max(100), password }), req.body);
    const hash = await hashPassword(body.password);
    const ok = await withTx(db, async (tx) => {
      const t = await tx.query<{ id: string; user_id: string }>('SELECT id, user_id FROM password_resets WHERE token_hash=$1 AND used_at IS NULL AND expires_at > now() FOR UPDATE', [sha256(body.token)]);
      const row = t.rows[0];
      if (!row) return false;
      await tx.query('UPDATE password_resets SET used_at=now() WHERE user_id=$1 AND used_at IS NULL', [row.user_id]);
      // Using the emailed link proves control of the inbox, so it also confirms the address (USR-023).
      await tx.query('UPDATE users SET password_hash=$2, email_verified_at=COALESCE(email_verified_at, now()) WHERE id=$1', [row.user_id, hash]);
      await tx.query('UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [row.user_id]);
      await tx.query("INSERT INTO audit_logs(actor_id, action, target, details) VALUES ($1,'password.reset',$2,$3)", [row.user_id, `user:${row.user_id}`, { via: 'self-service' }]);
      return true;
    });
    if (!ok) throw badRequest('This reset link is invalid or has expired. Ask for a new one.');
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.status(204).end();
  });

  /** Signed-in password change. Other sessions are signed out; the current one stays. */
  r.post('/password/change', authLimit, async (req, res) => {
    const u = requirePlayer(req);
    const body = parse(z.object({ currentPassword: z.string().min(1).max(200), newPassword: password }), req.body);
    const cur = await db.query<{ password_hash: string | null }>('SELECT password_hash FROM users WHERE id=$1', [u.id]);
    if (!(await verifyPassword(body.currentPassword, cur.rows[0]?.password_hash ?? null))) throw badRequest('Your current password is incorrect');
    const hash = await hashPassword(body.newPassword);
    await withTx(db, async (tx) => {
      await tx.query('UPDATE users SET password_hash=$2 WHERE id=$1', [u.id, hash]);
      await tx.query('UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL AND id<>$2', [u.id, u.sessionId]);
      await tx.query('UPDATE password_resets SET used_at=now() WHERE user_id=$1 AND used_at IS NULL', [u.id]);
      await tx.query("INSERT INTO audit_logs(actor_id, action, target, details) VALUES ($1,'password.change',$2,$3)", [u.id, `user:${u.id}`, { via: 'signed-in' }]);
    });
    res.status(204).end();
  });

  r.post('/logout', async (req, res) => {
    if (req.user) await db.query('UPDATE user_sessions SET revoked_at=now() WHERE id=$1', [req.user.sessionId]);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.status(204).end();
  });

  r.post('/logout-all', async (req, res) => {
    const u = requirePlayer(req);
    const out = await db.query('UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [u.id]);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.json({ revoked: out.rowCount });
  });

  r.get('/sessions', async (req, res) => {
    const u = requirePlayer(req);
    const out = await db.query('SELECT id, created_at, expires_at, user_agent, (id=$2) AS current FROM user_sessions WHERE user_id=$1 AND revoked_at IS NULL AND expires_at>now() ORDER BY created_at DESC LIMIT 50', [u.id, u.sessionId]);
    res.json({ sessions: out.rows });
  });

  r.get('/me', (req, res) => {
    const u = requireUser(req);
    res.json({ user: publicUser(u) });
  });

  r.use((_req, _res, next) => next(new ApiError(404, 'not_found', 'Unknown auth route')));
  return r;
}

function sha256(s: string) { return createHash('sha256').update(s).digest('hex'); }

function publicUser(u: { id: string; kind: string; role: string; username: string | null; displayName: string | null; managedBy?: string | null }) {
  return { id: u.id, kind: u.kind, role: u.role, username: u.username, displayName: u.displayName, managed: !!u.managedBy };
}
