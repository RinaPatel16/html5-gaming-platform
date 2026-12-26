import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requirePlayer } from '../auth';
import { badRequest, conflict, forbidden, parse, rateLimit } from '../http';
import { notify } from '../services/engagement';
import { allowedEndpoint, dispatchPush, PUSH_LIMITS, vapidKeys } from '../services/push';

/** Web push sign-up for this browser (OPS-010). Registered players only; never child profiles. */
export function pushRoutes(db: pg.Pool) {
  const r = Router();
  r.get('/push/key', (_req, res) => {
    const k = vapidKeys();
    res.json(k ? { publicKey: k.publicKey } : { publicKey: null });
  });
  r.get('/me/push/subscriptions', async (req, res) => {
    const u = requirePlayer(req);
    res.json({ count: (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM push_subscriptions WHERE user_id=$1', [u.id])).rows[0]!.n });
  });
  r.post('/me/push/subscriptions', rateLimit('push-subscribe', 10, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    if (u.managedBy) throw forbidden('Push notifications are not available on child profiles');
    const b = parse(z.object({ endpoint: z.string().url().max(1000), keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }) }), req.body);
    if (!allowedEndpoint(b.endpoint)) throw badRequest('That is not a browser push service');
    const n = (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM push_subscriptions WHERE user_id=$1 AND endpoint<>$2', [u.id, b.endpoint])).rows[0]!.n;
    if (n >= PUSH_LIMITS.perUser) throw conflict(`Push is on in ${PUSH_LIMITS.perUser} browsers already; turn it off in one first`);
    await db.query(`INSERT INTO push_subscriptions(user_id,endpoint,p256dh,auth) VALUES ($1,$2,$3,$4)
      ON CONFLICT (endpoint) DO UPDATE SET user_id=$1, p256dh=$3, auth=$4, failures=0`, [u.id, b.endpoint, b.keys.p256dh, b.keys.auth]);
    // Turning it on in a browser is the opt-in.
    await db.query(`INSERT INTO notification_prefs(user_id,prefs) VALUES ($1,'{"push":true}') ON CONFLICT (user_id) DO UPDATE SET prefs=notification_prefs.prefs || '{"push":true}', updated_at=now()`, [u.id]);
    res.status(201).json({ ok: true });
  });
  r.delete('/me/push/subscriptions', async (req, res) => {
    const u = requirePlayer(req);
    const b = parse(z.object({ endpoint: z.string().max(1000).optional() }), req.body ?? {});
    if (b.endpoint) await db.query('DELETE FROM push_subscriptions WHERE user_id=$1 AND endpoint=$2', [u.id, b.endpoint]);
    else await db.query('DELETE FROM push_subscriptions WHERE user_id=$1', [u.id]);
    res.json({ ok: true });
  });
  r.post('/me/push/test', rateLimit('push-test', 3, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    await notify(db, u.id, { kind: 'system', title: 'Push notifications are on', body: 'This is a test. You can turn push off in your notification settings.', link: '/notifications', dedupeKey: `push-test:${randomUUID()}` });
    res.json(await dispatchPush(db));
  });
  return r;
}
