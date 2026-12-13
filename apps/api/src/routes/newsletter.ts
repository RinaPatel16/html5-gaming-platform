import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { createHash, randomBytes } from 'node:crypto';
import { requireRole } from '../auth';
import { config } from '../config';
import { parse, rateLimit } from '../http';
import { sendMail } from '../services/mailer';

export const NEWSLETTER_CONSENT = 'Send me the Joyloop newsletter about new games and guides, at most twice a month. I am 16 or older. I can unsubscribe at any time.';
const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/**
 * Newsletter (SEO-005): double opt-in. The signup answer is the same whether or not the address is known, so it
 * cannot be used to find out who subscribes. Every email carries an unsubscribe link that works without signing in.
 */
export function newsletterRoutes(db: pg.Pool) {
  const r = Router();

  r.post('/newsletter', rateLimit('newsletter', 5, 60 * 60_000), async (req, res) => {
    const body = parse(z.object({ email: z.email().max(254).transform((e) => e.toLowerCase()), consent: z.literal(true), olderThan16: z.literal(true) }), req.body);
    const t = randomBytes(32).toString('base64url');
    const cur = (await db.query('SELECT status, created_at FROM newsletter_subscriptions WHERE email=$1', [body.email])).rows[0];
    // Confirmed addresses get nothing new; pending ones get one fresh link at most every 10 minutes.
    const resend = !cur || cur.status === 'unsubscribed' || (cur.status === 'pending' && Date.now() - new Date(cur.created_at).getTime() > 10 * 60_000);
    if (resend) {
      await db.query(`INSERT INTO newsletter_subscriptions(email,token_hash,consent_text) VALUES ($1,$2,$3)
        ON CONFLICT (email) DO UPDATE SET status='pending', token_hash=$2, consent_text=$3, created_at=now(), confirmed_at=NULL, unsubscribed_at=NULL`, [body.email, sha(t), NEWSLETTER_CONSENT]);
      await sendMail(db, {
        to: body.email, template: 'newsletter_confirm', secrets: [t], subject: `Confirm your ${config.brandName} newsletter subscription`,
        text: `Hi,\n\nSomeone (hopefully you) asked to receive the ${config.brandName} newsletter at this address. To confirm, open:\n\n${config.webOrigin}/newsletter?confirm=${t}\n\nIf this wasn't you, ignore this email and you won't hear from us again.\n\nUnsubscribe at any time: ${config.webOrigin}/newsletter?unsubscribe=${t}\n`,
      });
    }
    res.status(202).json({ ok: true, message: 'Check your inbox for a confirmation link.' });
  });

  r.post('/newsletter/confirm', rateLimit('newsletter-confirm', 30, 60_000), async (req, res) => {
    const { token: t } = parse(z.object({ token }), req.body);
    const u = await db.query("UPDATE newsletter_subscriptions SET status='confirmed', confirmed_at=now() WHERE token_hash=$1 AND status='pending' AND created_at > now() - interval '7 days' RETURNING email", [sha(t)]);
    const already = u.rowCount ? null : (await db.query("SELECT status FROM newsletter_subscriptions WHERE token_hash=$1", [sha(t)])).rows[0]?.status;
    if (!u.rowCount && already !== 'confirmed') { res.status(400).json({ error: { code: 'invalid_token', message: 'This link has expired or was already used. Sign up again to get a new one.' } }); return; }
    res.json({ status: 'confirmed' });
  });

  r.post('/newsletter/unsubscribe', rateLimit('newsletter-confirm', 30, 60_000), async (req, res) => {
    const { token: t } = parse(z.object({ token }), req.body);
    const u = await db.query("UPDATE newsletter_subscriptions SET status='unsubscribed', unsubscribed_at=now() WHERE token_hash=$1 AND status<>'unsubscribed' RETURNING email", [sha(t)]);
    const known = u.rowCount || (await db.query('SELECT 1 FROM newsletter_subscriptions WHERE token_hash=$1', [sha(t)])).rowCount;
    if (!known) { res.status(400).json({ error: { code: 'invalid_token', message: 'This unsubscribe link is not valid.' } }); return; }
    res.json({ status: 'unsubscribed' });
  });

  r.get('/admin/newsletter', async (req, res) => {
    requireRole(req, 'admin', 'editor');
    const c = await db.query('SELECT status, count(*)::int AS n FROM newsletter_subscriptions GROUP BY status');
    res.json({ counts: Object.fromEntries(c.rows.map((x) => [x.status, x.n])), consentText: NEWSLETTER_CONSENT });
  });

  return r;
}
