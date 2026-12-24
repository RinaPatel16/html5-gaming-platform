import { Router, type Request } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requireRole, requireUser } from '../auth';
import { withTx } from '../db';
import { ApiError, badRequest, conflict, forbidden, notFound, parse, rateLimit } from '../http';
import { BENEFITS, benefitsOf, hasBenefit } from '../services/entitlements';
import { emitTestEvent, providerById, receiptText, testCharge, testOrder, testStoreOrder } from '../services/payments';
import { reverseStoreOrder } from '../services/marketplace';
import { revokePurchase } from '../services/economy';

const premiumRequired = (what: string) => new ApiError(403, 'premium_required', `${what} is a Premium benefit`);
export const BENEFIT_TEXT: Record<string, string> = {
  'ad-free': 'No ads anywhere on the site',
  'extra-save-slots': 'Six save slots per game instead of three',
  'premium-cosmetics': 'Premium profile frames and titles',
  'detailed-stats': 'Detailed stats for every game you play',
  'subscriber-games': 'Play the Premium games',
};

async function flagOn(db: pg.Pool | pg.PoolClient) {
  return !!(await db.query<{ enabled: boolean }>("SELECT enabled FROM feature_flags WHERE key='subscriptions'")).rows[0]?.enabled;
}

/** Premium plans, subscriptions, payments and receipts (MON-003, MON-004, MON-009, ADM-011). Off behind 'subscriptions'. */
export function premiumRoutes(db: pg.Pool) {
  const r = Router();
  const admin = (req: Request) => requireRole(req, 'admin');
  const audit = (tx: pg.PoolClient, actor: string, action: string, target: string, details: object) =>
    tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)', [actor, action, target, details]);
  const planCard = (p: Record<string, any>) => ({ id: p.id, name: p.name, period: p.period, priceMinor: p.price_minor, currency: p.currency, benefits: (p.benefits as string[]).map((b) => ({ id: b, text: BENEFIT_TEXT[b] ?? b })), active: p.active });

  r.get('/premium', async (_req, res) => {
    const enabled = await flagOn(db);
    const plans = enabled ? (await db.query('SELECT * FROM plans WHERE active AND price_minor IS NOT NULL ORDER BY price_minor')).rows.map(planCard) : [];
    res.json({ enabled, plans, testMode: true });
  });

  r.get('/me/subscription', async (req, res) => {
    const u = requireUser(req);
    const s = (await db.query(`SELECT s.id, s.plan_id, p.name AS plan_name, s.status, s.current_period_end, s.cancel_at_period_end, s.grace_until, s.provider
      FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.user_id=$1 ORDER BY s.created_at DESC LIMIT 1`, [u.id])).rows[0];
    const payments = await db.query(`SELECT id, description, amount_minor, refunded_minor, currency, status, receipt_no, created_at, test_mode FROM payments WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50`, [u.id]);
    res.json({
      subscription: s ? { id: s.id, plan: { id: s.plan_id, name: s.plan_name }, status: s.status, renewsAt: s.status === 'active' && !s.cancel_at_period_end ? s.current_period_end : null,
        endsAt: s.cancel_at_period_end ? s.current_period_end : s.status === 'past_due' ? s.grace_until : null, cancelAtPeriodEnd: s.cancel_at_period_end, testMode: s.provider === 'test' } : null,
      benefits: (await benefitsOf(db, u.id)).map((b) => ({ id: b, text: BENEFIT_TEXT[b] ?? b })),
      payments: payments.rows.map((p) => ({ id: p.id, description: p.description, amountMinor: p.amount_minor, refundedMinor: p.refunded_minor, currency: p.currency, status: p.status, receiptNo: p.receipt_no, createdAt: p.created_at, testMode: p.test_mode })),
    });
  });

  /** Start a subscription. Adults only; the purchase completes on the provider's checkout page. */
  r.post('/me/subscription', rateLimit('subscribe', 10, 60_000), async (req, res) => {
    const u = requireUser(req);
    if (!(await flagOn(db))) throw new ApiError(404, 'not_found', 'Premium is not available yet');
    const b = parse(z.object({ planId: z.string().regex(/^[a-z0-9-]{2,40}$/), provider: z.enum(['test']).default('test') }), req.body);
    const me = (await db.query<{ kind: string; age_band: string | null; managed_by: string | null }>('SELECT kind, age_band, managed_by FROM users WHERE id=$1', [u.id])).rows[0]!;
    if (me.kind === 'guest') throw new ApiError(401, 'unauthorized', 'Create an account to subscribe');
    if (me.managed_by || me.age_band !== '18+') throw forbidden('Only adults can buy Premium. Ask a parent or guardian.');
    const plan = (await db.query('SELECT * FROM plans WHERE id=$1 AND active AND price_minor IS NOT NULL', [b.planId])).rows[0];
    if (!plan) throw notFound('Plan');
    const provider = providerById(b.provider);
    if (!provider) throw new ApiError(503, 'unavailable', 'Payments are not available');
    const out = await withTx(db, async (tx) => {
      const live = (await tx.query("SELECT id, status, provider_ref FROM subscriptions WHERE user_id=$1 AND status IN ('pending','active','past_due') FOR UPDATE", [u.id])).rows[0];
      if (live?.status === 'active' || live?.status === 'past_due') throw conflict('You already have Premium');
      if (live) await tx.query("UPDATE subscriptions SET status='expired', canceled_at=now() WHERE id=$1", [live.id]); // an abandoned checkout
      const id = (await tx.query<{ id: string }>("INSERT INTO subscriptions(user_id,plan_id,provider,provider_ref,status) VALUES ($1,$2,$3,'pending:' || gen_random_uuid(),'pending') RETURNING id", [u.id, plan.id, provider.id])).rows[0]!.id;
      const co = await provider.createCheckout({ subscriptionId: id, planId: plan.id, amountMinor: plan.price_minor, currency: plan.currency });
      await tx.query('UPDATE subscriptions SET provider_ref=$2 WHERE id=$1', [id, co.providerRef]);
      return co;
    });
    res.status(201).json({ checkoutUrl: out.checkoutUrl, testMode: provider.testMode });
  });

  /** Cancel: benefits last until the end of the paid period, and nothing renews. */
  r.post('/me/subscription/cancel', async (req, res) => {
    const u = requireUser(req);
    const s = (await db.query("SELECT id, provider, provider_ref, status FROM subscriptions WHERE user_id=$1 AND status IN ('pending','active','past_due')", [u.id])).rows[0];
    if (!s) throw notFound('Subscription');
    await providerById(s.provider)?.cancel(s.provider_ref);
    if (s.status === 'active') await db.query('UPDATE subscriptions SET cancel_at_period_end=true, canceled_at=now() WHERE id=$1', [s.id]);
    else {
      await db.query("UPDATE subscriptions SET status='canceled', canceled_at=now() WHERE id=$1", [s.id]);
      await db.query('UPDATE entitlements SET ends_at=now() WHERE subscription_id=$1 AND (ends_at IS NULL OR ends_at > now())', [s.id]);
    }
    res.json({ ok: true });
  });

  r.post('/me/subscription/resume', async (req, res) => {
    const u = requireUser(req);
    const up = await db.query("UPDATE subscriptions SET cancel_at_period_end=false, canceled_at=NULL WHERE user_id=$1 AND status='active' AND cancel_at_period_end AND current_period_end > now()", [u.id]);
    if (!up.rowCount) throw notFound('Cancelled subscription');
    res.json({ ok: true });
  });

  r.get('/me/payments/:id/receipt', async (req, res) => {
    const u = requireUser(req);
    const id = parse(z.string().uuid(), req.params.id);
    const p = (await db.query("SELECT * FROM payments WHERE id=$1 AND user_id=$2 AND receipt_no IS NOT NULL", [id, u.id])).rows[0];
    if (!p) throw notFound('Receipt');
    res.json({ receiptNo: p.receipt_no, description: p.description, amountMinor: p.amount_minor, refundedMinor: p.refunded_minor, currency: p.currency, status: p.status, createdAt: p.created_at, testMode: p.test_mode,
      text: receiptText({ receiptNo: p.receipt_no, description: p.description, amountMinor: p.amount_minor, currency: p.currency, periodStart: p.period_start.toISOString(), periodEnd: p.period_end.toISOString(), testMode: p.test_mode, refundedMinor: p.refunded_minor }) });
  });

  /* ---------- Test provider checkout (never in production) ---------- */
  r.get('/payments/test/checkout/:ref', async (req, res) => {
    const u = requireUser(req);
    if (!providerById('test')) throw notFound('Checkout');
    const o = (await db.query("SELECT sp.status, si.name, si.price_minor, si.currency FROM shop_purchases sp JOIN shop_items si ON si.id=sp.item_id WHERE sp.provider='test' AND sp.provider_ref=$1 AND sp.user_id=$2", [req.params.ref, u.id])).rows[0];
    if (o) { res.json({ plan: o.name, priceMinor: o.price_minor, currency: o.currency, period: null, status: o.status, testMode: true }); return; }
    const so = (await db.query("SELECT so.status, so.amount_minor, so.currency, COALESCE(p.title, b.title) AS title FROM store_orders so LEFT JOIN store_products p ON p.id=so.product_id LEFT JOIN store_bundles b ON b.id=so.bundle_id WHERE so.provider='test' AND so.provider_ref=$1 AND so.user_id=$2", [req.params.ref, u.id])).rows[0];
    if (so) { res.json({ plan: so.title, priceMinor: so.amount_minor, currency: so.currency, period: null, status: so.status === 'paid' ? 'completed' : so.status, testMode: true, kind: 'store' }); return; }
    const s = (await db.query("SELECT s.status, p.name, p.price_minor, p.currency, p.period FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.provider='test' AND s.provider_ref=$1 AND s.user_id=$2", [req.params.ref, u.id])).rows[0];
    if (!s) throw notFound('Checkout');
    const carrier = !!(await db.query("SELECT enabled FROM feature_flags WHERE key='carrier-billing'")).rows[0]?.enabled;
    res.json({ plan: s.name, priceMinor: s.price_minor, currency: s.currency, period: s.period, status: s.status, testMode: true, carrier });
  });

  r.post('/payments/test/checkout/:ref', rateLimit('test-checkout', 10, 60_000), async (req, res) => {
    const u = requireUser(req);
    if (!providerById('test')) throw notFound('Checkout');
    const b = parse(z.object({ outcome: z.enum(['pay', 'decline']) }), req.body);
    const o = (await db.query("SELECT id, status FROM shop_purchases WHERE provider='test' AND provider_ref=$1 AND user_id=$2", [req.params.ref, u.id])).rows[0];
    if (o) {
      if (o.status !== 'pending') throw conflict('This checkout is already finished');
      res.json({ outcome: (await testOrder(db, o.id, b.outcome)).outcome });
      return;
    }
    const so = (await db.query("SELECT id, status FROM store_orders WHERE provider='test' AND provider_ref=$1 AND user_id=$2", [req.params.ref, u.id])).rows[0];
    if (so) {
      if (so.status !== 'pending') throw conflict('This checkout is already finished');
      res.json({ outcome: (await testStoreOrder(db, so.id, b.outcome)).outcome });
      return;
    }
    const s = (await db.query("SELECT id, status FROM subscriptions WHERE provider='test' AND provider_ref=$1 AND user_id=$2", [req.params.ref, u.id])).rows[0];
    if (!s) throw notFound('Checkout');
    if (s.status !== 'pending') throw conflict('This checkout is already finished');
    const r2 = await testCharge(db, s.id, b.outcome);
    res.json({ outcome: r2.outcome });
  });

  /* ---------- Benefits that need their own endpoint ---------- */

  /** Detailed stats (premium): per game runs, best, average, median, play time and the last 30 days. */
  r.get('/me/stats/detailed', async (req, res) => {
    const u = requireUser(req);
    if (!(await hasBenefit(db, u.id, 'detailed-stats'))) throw premiumRequired('Detailed stats');
    const rows = await db.query(`SELECT g.slug, g.title, count(*)::int AS runs, max(s.score)::int AS best, round(avg(s.score))::int AS average,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY s.score)::int AS median, coalesce(sum(s.duration_ms),0)::bigint AS play_ms,
        count(*) FILTER (WHERE s.finished_at > now() - interval '30 days')::int AS runs_30d,
        round(avg(s.score) FILTER (WHERE s.finished_at > now() - interval '30 days'))::int AS average_30d
      FROM game_sessions s JOIN games g ON g.id=s.game_id WHERE s.user_id=$1 AND s.status='finished' GROUP BY g.id ORDER BY runs DESC`, [u.id]);
    res.json({ games: rows.rows.map((x) => ({ slug: x.slug, title: x.title, runs: x.runs, best: x.best, average: x.average, median: x.median, playMinutes: Math.round(Number(x.play_ms) / 60000), runs30d: x.runs_30d, average30d: x.average_30d })) });
  });

  /* ---------- Admin (ADM-011) ---------- */

  r.get('/admin/premium', async (req, res) => {
    admin(req);
    const plans = (await db.query('SELECT * FROM plans ORDER BY id')).rows.map(planCard);
    const subs = (await db.query("SELECT status, count(*)::int AS n FROM subscriptions GROUP BY status")).rows;
    const recent = (await db.query(`SELECT p.id, p.description, p.amount_minor, p.refunded_minor, p.currency, p.status, p.receipt_no, p.created_at, p.test_mode, u.username
      FROM payments p LEFT JOIN users u ON u.id=p.user_id ORDER BY p.created_at DESC LIMIT 50`)).rows;
    res.json({ enabled: await flagOn(db), plans, subscriptions: Object.fromEntries(subs.map((s) => [s.status, s.n])), payments: recent });
  });

  r.put('/admin/plans/:id', async (req, res) => {
    const u = admin(req);
    const id = parse(z.string().regex(/^[a-z0-9-]{2,40}$/), req.params.id);
    const b = parse(z.object({ name: z.string().trim().min(2).max(60), period: z.enum(['month', 'year']), priceMinor: z.number().int().positive().nullable(), currency: z.string().regex(/^[A-Z]{3}$/),
      benefits: z.array(z.enum(BENEFITS)).min(1), active: z.boolean(), reason: z.string().trim().min(3).max(300) }), req.body);
    if (b.active && b.priceMinor === null) throw badRequest('A plan needs a price before it can be offered');
    await withTx(db, async (tx) => {
      const before = (await tx.query('SELECT * FROM plans WHERE id=$1', [id])).rows[0] ?? null;
      await tx.query(`INSERT INTO plans(id,name,period,price_minor,currency,benefits,active) VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (id) DO UPDATE SET name=$2, period=$3, price_minor=$4, currency=$5, benefits=$6, active=$7, updated_at=now()`, [id, b.name, b.period, b.priceMinor, b.currency, b.benefits, b.active]);
      await audit(tx, u.id, 'premium.plan', `plan:${id}`, { reason: b.reason, before: before && planCard(before), after: { ...b, reason: undefined } });
    });
    res.json(planCard((await db.query('SELECT * FROM plans WHERE id=$1', [id])).rows[0]));
  });

  /** Refund all or part of a payment. A full refund of a subscription payment also ends the subscription now. */
  r.post('/admin/payments/:id/refund', async (req, res) => {
    const u = admin(req);
    const id = parse(z.string().uuid(), req.params.id);
    const b = parse(z.object({ amountMinor: z.number().int().positive().optional(), reason: z.string().trim().min(3).max(300) }), req.body);
    const p = (await db.query("SELECT p.*, s.provider_ref AS sub_ref FROM payments p LEFT JOIN subscriptions s ON s.id=p.subscription_id WHERE p.id=$1", [id])).rows[0];
    if (!p) throw notFound('Payment');
    if (!['succeeded', 'partially_refunded'].includes(p.status)) throw conflict('Only successful payments can be refunded');
    const amount = b.amountMinor ?? p.amount_minor - p.refunded_minor;
    if (amount <= 0 || amount > p.amount_minor - p.refunded_minor) throw badRequest('Refund is more than what is left on this payment');
    const provider = providerById(p.provider);
    if (!provider) throw new ApiError(503, 'unavailable', 'Payment provider not available');
    const ref = await provider.refund(p.provider_ref, amount);
    const full = p.refunded_minor + amount === p.amount_minor;
    await withTx(db, async (tx) => {
      await tx.query('INSERT INTO refunds(payment_id,amount_minor,reason,provider_ref,actor_id) VALUES ($1,$2,$3,$4,$5)', [id, amount, b.reason, ref.refundRef, u.id]);
      await tx.query("UPDATE payments SET refunded_minor=refunded_minor+$2, status=CASE WHEN refunded_minor+$2=amount_minor THEN 'refunded' ELSE 'partially_refunded' END WHERE id=$1", [id, amount]);
      await audit(tx, u.id, 'payments.refund', `payment:${id}`, { reason: b.reason, amountMinor: amount, full });
    });
    if (full && p.subscription_id) {
      await emitTestEventOrCancel(db, p.provider, p.sub_ref);
    }
    if (full && p.purchase_id) await withTx(db, (tx) => revokePurchase(tx, p.purchase_id));
    if (p.store_order_id) await withTx(db, (tx) => reverseStoreOrder(tx, p.store_order_id, amount, full));
    res.json({ refundedMinor: p.refunded_minor + amount, status: full ? 'refunded' : 'partially_refunded' });
  });

  /** Support can grant a benefit for a while (for example after a problem), with a reason. */
  r.post('/admin/entitlements', async (req, res) => {
    const u = admin(req);
    const b = parse(z.object({ username: z.string().min(2).max(40), benefit: z.enum(BENEFITS), days: z.number().int().min(1).max(366), reason: z.string().trim().min(3).max(300) }), req.body);
    const target = (await db.query<{ id: string }>("SELECT id FROM users WHERE lower(username)=lower($1) AND kind='player'", [b.username])).rows[0];
    if (!target) throw notFound('Player');
    await withTx(db, async (tx) => {
      await tx.query("INSERT INTO entitlements(user_id,benefit,source,ends_at) VALUES ($1,$2,'support',now() + make_interval(days => $3))", [target.id, b.benefit, b.days]);
      await audit(tx, u.id, 'premium.grant', `user:${target.id}`, { reason: b.reason, benefit: b.benefit, days: b.days });
    });
    res.status(201).json({ ok: true });
  });

  /** Test provider only: charge the next period now, paid or declined, to exercise renewals and failures. */
  r.post('/admin/subscriptions/:id/test-renewal', async (req, res) => {
    const u = admin(req);
    const id = parse(z.string().uuid(), req.params.id);
    const b = parse(z.object({ outcome: z.enum(['pay', 'decline']), reason: z.string().trim().min(3).max(300) }), req.body);
    if (!providerById('test')) throw notFound('Test provider');
    const out = await testCharge(db, id, b.outcome).catch(() => { throw notFound('Test subscription'); });
    await withTx(db, (tx) => audit(tx, u.id, 'payments.test-renewal', `subscription:${id}`, { reason: b.reason, outcome: b.outcome }));
    res.json(out);
  });

  /** Revenue reconciliation: payments booked per day against the provider events we received and what happened to them. */
  r.get('/admin/payments/reconciliation', async (req, res) => {
    admin(req);
    const q = parse(z.object({ from: z.string().date(), to: z.string().date() }), req.query);
    const days = await db.query(`SELECT (created_at AT TIME ZONE 'utc')::date::text AS day, currency,
        count(*) FILTER (WHERE status <> 'failed')::int AS paid, count(*) FILTER (WHERE status='failed')::int AS failed,
        coalesce(sum(amount_minor) FILTER (WHERE status <> 'failed'),0)::bigint AS gross_minor, coalesce(sum(refunded_minor),0)::bigint AS refunded_minor, bool_or(test_mode) AS test_mode
      FROM payments WHERE (created_at AT TIME ZONE 'utc')::date BETWEEN $1 AND $2 GROUP BY 1,2 ORDER BY 1`, [q.from, q.to]);
    const events = await db.query(`SELECT (received_at AT TIME ZONE 'utc')::date::text AS day, type, outcome, count(*)::int AS n FROM payment_events
      WHERE (received_at AT TIME ZONE 'utc')::date BETWEEN $1 AND $2 GROUP BY 1,2,3 ORDER BY 1`, [q.from, q.to]);
    // A paid event that did not book a payment, or a payment with no event, needs a look.
    const unmatched = await db.query(`SELECT p.id, p.provider_ref, p.created_at FROM payments p WHERE p.status <> 'failed' AND (p.created_at AT TIME ZONE 'utc')::date BETWEEN $1 AND $2
        AND NOT EXISTS (SELECT 1 FROM payment_events e WHERE e.provider=p.provider AND e.payload->>'paymentRef'=p.provider_ref)`, [q.from, q.to]);
    const unknown = await db.query(`SELECT event_id, type, received_at FROM payment_events WHERE outcome='unknown subscription' AND (received_at AT TIME ZONE 'utc')::date BETWEEN $1 AND $2`, [q.from, q.to]);
    res.json({ days: days.rows.map((d) => ({ day: d.day, currency: d.currency, paid: d.paid, failed: d.failed, grossMinor: Number(d.gross_minor), refundedMinor: Number(d.refunded_minor), netMinor: Number(d.gross_minor) - Number(d.refunded_minor), testMode: d.test_mode })),
      events: events.rows, paymentsWithoutEvent: unmatched.rows, eventsWithoutSubscription: unknown.rows });
  });

  /* ---------- Contracts register (ADM-011) ---------- */
  const contractBody = z.object({ counterparty: z.string().trim().min(2).max(120), kind: z.enum(['game-provider', 'ad-network', 'payment-provider', 'sponsor', 'other']),
    status: z.enum(['draft', 'awaiting-owner', 'signed', 'ended']), startsAt: z.string().date().nullable().optional(), endsAt: z.string().date().nullable().optional(),
    valueMinor: z.number().int().min(0).nullable().optional(), currency: z.string().regex(/^[A-Z]{3}$/).nullable().optional(), documentRef: z.string().max(300).nullable().optional(), notes: z.string().max(2000).default('') });

  r.get('/admin/contracts', async (req, res) => {
    admin(req);
    res.json({ items: (await db.query("SELECT *, (ends_at IS NOT NULL AND ends_at < current_date + 30 AND status='signed') AS ending_soon FROM contracts ORDER BY status, ends_at NULLS LAST")).rows });
  });
  r.post('/admin/contracts', async (req, res) => {
    const u = admin(req);
    const b = parse(contractBody.extend({ reason: z.string().trim().min(3).max(300) }), req.body);
    if (b.startsAt && b.endsAt && b.endsAt < b.startsAt) throw badRequest('End date is before the start date');
    const id = await withTx(db, async (tx) => {
      const ins = await tx.query(`INSERT INTO contracts(counterparty,kind,status,starts_at,ends_at,value_minor,currency,document_ref,notes,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [b.counterparty, b.kind, b.status, b.startsAt ?? null, b.endsAt ?? null, b.valueMinor ?? null, b.currency ?? null, b.documentRef ?? null, b.notes, u.id]);
      await audit(tx, u.id, 'contracts.create', `contract:${ins.rows[0].id}`, { reason: b.reason, counterparty: b.counterparty, status: b.status });
      return ins.rows[0].id;
    });
    res.status(201).json({ id });
  });
  r.patch('/admin/contracts/:id', async (req, res) => {
    const u = admin(req);
    const id = parse(z.string().uuid(), req.params.id);
    const b = parse(z.object({ status: z.enum(['draft', 'awaiting-owner', 'signed', 'ended']).optional(), endsAt: z.string().date().nullable().optional(), notes: z.string().max(2000).optional(), reason: z.string().trim().min(3).max(300) }), req.body);
    await withTx(db, async (tx) => {
      const up = await tx.query('UPDATE contracts SET status=COALESCE($2,status), ends_at=CASE WHEN $5 THEN $3::date ELSE ends_at END, notes=COALESCE($4,notes), updated_at=now() WHERE id=$1', [id, b.status ?? null, b.endsAt ?? null, b.notes ?? null, b.endsAt !== undefined]);
      if (!up.rowCount) throw notFound('Contract');
      await audit(tx, u.id, 'contracts.update', `contract:${id}`, { reason: b.reason, status: b.status, endsAt: b.endsAt });
    });
    res.status(204).end();
  });

  /** MON-009: mark a game as Premium only. */
  r.put('/admin/games/:slug/subscriber-only', async (req, res) => {
    const u = admin(req);
    const b = parse(z.object({ value: z.boolean(), reason: z.string().trim().min(3).max(300) }), req.body);
    await withTx(db, async (tx) => {
      const up = await tx.query('UPDATE games SET subscriber_only=$2, updated_at=now() WHERE slug=$1', [req.params.slug, b.value]);
      if (!up.rowCount) throw notFound('Game');
      await audit(tx, u.id, 'games.subscriber-only', `game:${req.params.slug}`, { reason: b.reason, value: b.value });
    });
    res.json({ subscriberOnly: b.value });
  });

  return r;
}

async function emitTestEventOrCancel(db: pg.Pool, providerId: string, subRef: string) {
  if (providerId === 'test') await emitTestEvent(db, { type: 'subscription.canceled', subscriptionRef: subRef });
}

/** MON-009: subscriber-only games need the subscriber-games benefit to start. */
export async function assertSubscriberGame(db: pg.Pool, userId: string, subscriberOnly: boolean) {
  if (subscriberOnly && !(await hasBenefit(db, userId, 'subscriber-games'))) throw premiumRequired('This game');
}

/** Save slots: three for everyone, six with the extra-save-slots benefit. */
export async function saveSlotLimit(db: pg.Pool, userId: string) {
  return (await hasBenefit(db, userId, 'extra-save-slots')) ? 6 : 3;
}
