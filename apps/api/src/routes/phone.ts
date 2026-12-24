import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requirePlayer, requireRole, requireUser } from '../auth';
import { withTx } from '../db';
import { ApiError, badRequest, conflict, notFound, parse, rateLimit } from '../http';
import { carrierBilling, checkCode, maskPhone, normalisePhone, sendCode } from '../services/phone';
import { config } from '../config';
import { testCharge } from '../services/payments';
import { clearTenantCache } from '../services/tenants';

/** Verified phone on an account (USR-011), the test SMS outbox, partner sign-in secrets and carrier billing (I18N-003). */
export function phoneRoutes(db: pg.Pool) {
  const r = Router();
  const flag = async (key: string) => !!(await db.query('SELECT enabled FROM feature_flags WHERE key=$1', [key])).rows[0]?.enabled;

  r.get('/me/phone', async (req, res) => {
    const u = requirePlayer(req);
    const p = (await db.query<{ phone: string; verified_at: string }>('SELECT phone, verified_at FROM user_phones WHERE user_id=$1', [u.id])).rows[0];
    res.json({ available: await flag('phone-login'), phone: p ? { masked: maskPhone(p.phone), verifiedAt: p.verified_at } : null });
  });
  r.post('/me/phone/start', rateLimit('phone-start', 5, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    if (!(await flag('phone-login'))) throw notFound('Phone sign-in');
    const phone = normalisePhone(parse(z.object({ phone: z.string().max(30) }), req.body).phone);
    if (!phone) throw badRequest('Enter the number with its country code, like +91 98765 43210');
    const taken = (await db.query<{ user_id: string }>('SELECT user_id FROM user_phones WHERE phone=$1', [phone])).rows[0];
    if (taken && taken.user_id !== u.id) throw conflict('That number is already on another account');
    await sendCode(db, phone, 'link', u.id, null, (c) => `${c} is your Joyloop code to add this phone. It works for 5 minutes.`);
    res.status(202).json({ sent: true, to: maskPhone(phone) });
  });
  r.post('/me/phone/verify', rateLimit('phone-verify', 10, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const b = parse(z.object({ phone: z.string().max(30), code: z.string().trim().max(10) }), req.body);
    const phone = normalisePhone(b.phone);
    if (!phone) throw badRequest('Enter the number with its country code');
    const ok = await withTx(db, async (tx) => {
      const hit = await checkCode(tx, phone, 'link', b.code, null, u.id);
      if (!hit || hit.userId !== u.id) return false;
      await tx.query('INSERT INTO user_phones(user_id,phone) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET phone=$2, verified_at=now()', [u.id, phone]);
      return true;
    });
    if (!ok) throw new ApiError(400, 'bad_code', 'That code is not right or has expired');
    res.json({ phone: maskPhone(phone) });
  });
  r.delete('/me/phone', async (req, res) => {
    const u = requirePlayer(req);
    await db.query('DELETE FROM user_phones WHERE user_id=$1', [u.id]);
    res.json({ ok: true });
  });

  /** Test SMS outbox (staff, never in production). */
  r.get('/admin/sms-outbox', async (req, res) => {
    requireRole(req, 'admin');
    if (config.isProd) throw notFound('Outbox');
    res.json({ items: (await db.query('SELECT id, phone, body, provider, created_at FROM sms_outbox ORDER BY created_at DESC LIMIT 50')).rows });
  });

  /** A partner's sign-in secret (I18N-003): made here, shown once, audited. */
  r.post('/admin/tenants/:slug/sso-secret', async (req, res) => {
    const actor = requireRole(req, 'admin');
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
    const secret = randomBytes(32).toString('base64url');
    const out = await db.query('UPDATE tenants SET sso_secret=$2, updated_at=now() WHERE slug=$1 RETURNING slug', [req.params.slug, secret]);
    if (!out.rowCount) throw notFound('Site');
    await db.query("INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,'tenant.sso_secret',$2,$3)", [actor.id, `tenant:${req.params.slug}`, { reason }]);
    clearTenantCache();
    res.json({ secret });
  });

  /** Carrier billing (test adapter): pay a test Premium checkout from a mobile balance, confirmed by a code. */
  r.post('/payments/test/checkout/:ref/carrier/start', rateLimit('carrier-start', 5, 60_000), async (req, res) => {
    const u = requireUser(req);
    if (!carrierBilling() || !(await flag('carrier-billing'))) throw notFound('Mobile billing');
    const phone = normalisePhone(parse(z.object({ phone: z.string().max(30) }), req.body).phone);
    if (!phone) throw badRequest('Enter the number with its country code');
    const s = (await db.query("SELECT s.id, s.status, p.price_minor, p.currency, p.name FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.provider='test' AND s.provider_ref=$1 AND s.user_id=$2", [req.params.ref, u.id])).rows[0];
    if (!s) throw notFound('Checkout');
    if (s.status !== 'pending') throw conflict('This checkout is already finished');
    await sendCode(db, phone, 'carrier', u.id, req.params.ref, (c) => `${c} confirms ${s.name} (${(s.price_minor / 100).toFixed(2)} ${s.currency}) on your mobile bill. TEST: no money moves.`);
    res.status(202).json({ sent: true, to: maskPhone(phone) });
  });
  r.post('/payments/test/checkout/:ref/carrier/confirm', rateLimit('carrier-confirm', 10, 60_000), async (req, res) => {
    const u = requireUser(req);
    if (!carrierBilling() || !(await flag('carrier-billing'))) throw notFound('Mobile billing');
    const b = parse(z.object({ phone: z.string().max(30), code: z.string().trim().max(10) }), req.body);
    const phone = normalisePhone(b.phone);
    const hit = phone ? await withTx(db, (tx) => checkCode(tx, phone, 'carrier', b.code, req.params.ref, u.id)) : null;
    if (!hit || hit.userId !== u.id) throw new ApiError(400, 'bad_code', 'That code is not right or has expired');
    const s = (await db.query("SELECT id, status FROM subscriptions WHERE provider='test' AND provider_ref=$1 AND user_id=$2", [req.params.ref, u.id])).rows[0];
    if (!s || s.status !== 'pending') throw conflict('This checkout is already finished');
    res.json({ outcome: (await testCharge(db, s.id, 'pay')).outcome, method: 'carrier' });
  });

  return r;
}
