import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type pg from 'pg';
import { config } from '../config';
import { withTx } from '../db';
import { sendMail } from './mailer';
import { deliverItem } from './economy';
import { fulfilStoreOrder } from './marketplace';

/**
 * Payment provider interface (MON-004). A real provider (Razorpay, Stripe...) is added only after the owner picks one
 * and approves the agreement. Until then the only provider is 'test', which never moves money and is refused in production.
 */
export interface ProviderEvent {
  id: string;
  type: 'invoice.paid' | 'invoice.payment_failed' | 'subscription.canceled' | 'refund.succeeded' | 'order.paid' | 'order.failed';
  created: number;
  subscriptionRef?: string;
  /** One-off item orders (MON-005). */
  orderRef?: string;
  paymentRef?: string;
  amountMinor?: number;
  currency?: string;
  periodStart?: string;
  periodEnd?: string;
  refundMinor?: number;
}
export interface PaymentProvider {
  id: string;
  testMode: boolean;
  createCheckout(input: { subscriptionId: string; planId: string; amountMinor: number; currency: string }): Promise<{ providerRef: string; checkoutUrl: string }>;
  /** Verifies the signature and freshness of a webhook body. Throws when either is wrong. */
  verifyWebhook(raw: Buffer, headers: Record<string, string | string[] | undefined>): ProviderEvent;
  refund(paymentRef: string, amountMinor: number): Promise<{ refundRef: string }>;
  cancel(subscriptionRef: string): Promise<void>;
}

export class WebhookError extends Error {}

const TEST_SECRET = process.env.PAYMENTS_TEST_SECRET ?? 'dev-only-test-payments-secret';
const MAX_AGE_S = 300;

export function signTestEvent(raw: string, ts = Math.floor(Date.now() / 1000), secret = TEST_SECRET) {
  return `t=${ts},v1=${createHmac('sha256', secret).update(`${ts}.${raw}`).digest('hex')}`;
}

/** The test provider: hosted "checkout" is our own /checkout/test page; events are signed like a real provider's. */
export const testProvider: PaymentProvider = {
  id: 'test',
  testMode: true,
  async createCheckout({ subscriptionId }) {
    const providerRef = `test_sub_${subscriptionId.replace(/-/g, '').slice(0, 20)}`;
    return { providerRef, checkoutUrl: `/checkout/test/${providerRef}` };
  },
  verifyWebhook(raw, headers) {
    const h = String(headers['x-test-signature'] ?? '');
    const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(h);
    if (!m) throw new WebhookError('Missing or malformed signature');
    const ts = Number(m[1]);
    if (Math.abs(Date.now() / 1000 - ts) > MAX_AGE_S) throw new WebhookError('Signature too old');
    const want = createHmac('sha256', TEST_SECRET).update(`${ts}.${raw.toString('utf8')}`).digest();
    const got = Buffer.from(m[2]!, 'hex');
    if (got.length !== want.length || !timingSafeEqual(got, want)) throw new WebhookError('Bad signature');
    return JSON.parse(raw.toString('utf8')) as ProviderEvent;
  },
  async refund() { return { refundRef: `test_re_${randomUUID().slice(0, 18)}` }; },
  async cancel() { /* the test provider stops renewing on its own once we mark cancel_at_period_end */ },
};

export function providerById(id: string): PaymentProvider | null {
  if (id === 'test' && !config.isProd) return testProvider;
  return null;
}

const addPeriod = (from: Date, period: 'month' | 'year') => {
  const d = new Date(from);
  if (period === 'month') d.setUTCMonth(d.getUTCMonth() + 1); else d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d;
};
export const GRACE_DAYS = 3;

/** Builds a signed test event and runs it through the same webhook path a real provider would use. */
export async function emitTestEvent(db: pg.Pool, ev: Omit<ProviderEvent, 'id' | 'created'>) {
  const event: ProviderEvent = { id: `evt_${randomUUID()}`, created: Math.floor(Date.now() / 1000), ...ev };
  const raw = JSON.stringify(event);
  return handleWebhook(db, 'test', Buffer.from(raw), { 'x-test-signature': signTestEvent(raw) });
}

/** The test provider's renewal: charge the next period for a subscription whose period has ended. */
export async function testCharge(db: pg.Pool, subscriptionId: string, outcome: 'pay' | 'decline') {
  const s = (await db.query(`SELECT s.*, p.price_minor, p.currency, p.period FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.id=$1 AND s.provider='test'`, [subscriptionId])).rows[0];
  if (!s) throw new Error('No such test subscription');
  const start = s.status === 'pending' || !s.current_period_end ? new Date() : new Date(s.current_period_end);
  const end = addPeriod(start, s.period);
  return emitTestEvent(db, outcome === 'pay'
    ? { type: 'invoice.paid', subscriptionRef: s.provider_ref, paymentRef: `test_pay_${randomUUID().slice(0, 18)}`, amountMinor: s.price_minor, currency: s.currency, periodStart: start.toISOString(), periodEnd: end.toISOString() }
    : { type: 'invoice.payment_failed', subscriptionRef: s.provider_ref, paymentRef: `test_fail_${randomUUID().slice(0, 18)}`, amountMinor: s.price_minor, currency: s.currency });
}

/**
 * Webhook handling. Each event is stored once by its id, so duplicates and replays change nothing.
 * Payments are recorded once by the provider's payment id. Benefits follow the paid period (plus a short grace on failure).
 */
export async function handleWebhook(db: pg.Pool, providerId: string, raw: Buffer, headers: Record<string, string | string[] | undefined>) {
  const provider = providerById(providerId);
  if (!provider) throw new WebhookError('Unknown provider');
  const ev = provider.verifyWebhook(raw, headers);
  const out = await withTx(db, async (tx) => {
    const first = await tx.query('INSERT INTO payment_events(provider,event_id,type,payload) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [providerId, ev.id, ev.type, ev]);
    if (!first.rowCount) return { outcome: 'duplicate' as const, mail: null };
    if (ev.orderRef) {
      const outcome = await orderEvent(tx, providerId, provider.testMode, ev);
      await tx.query('UPDATE payment_events SET outcome=$3 WHERE provider=$1 AND event_id=$2', [providerId, ev.id, outcome]);
      return { outcome, mail: null };
    }
    const s = (await tx.query(`SELECT s.*, p.name AS plan_name, p.benefits FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.provider=$1 AND s.provider_ref=$2 FOR UPDATE OF s`, [providerId, ev.subscriptionRef ?? ''])).rows[0];
    let outcome = 'ignored';
    let mail: { to: string; subject: string; text: string } | null = null;
    if (!s) outcome = 'unknown subscription';
    else if (ev.type === 'invoice.paid') {
      const ins = await tx.query(`INSERT INTO payments(user_id,subscription_id,provider,provider_ref,description,amount_minor,currency,status,receipt_no,period_start,period_end,test_mode)
        VALUES ($1,$2,$3,$4,$5,$6,$7,'succeeded','JL-' || nextval('receipt_seq'),$8,$9,$10) ON CONFLICT (provider, provider_ref) DO NOTHING RETURNING id, receipt_no`,
        [s.user_id, s.id, providerId, ev.paymentRef, `${s.plan_name} (${ev.periodStart!.slice(0, 10)} to ${ev.periodEnd!.slice(0, 10)})`, ev.amountMinor, ev.currency, ev.periodStart, ev.periodEnd, provider.testMode]);
      if (ins.rowCount) {
        await tx.query(`UPDATE subscriptions SET status='active', current_period_start=COALESCE(current_period_start,$2), current_period_end=$3, grace_until=NULL WHERE id=$1`, [s.id, ev.periodStart, ev.periodEnd]);
        await setBenefits(tx, s.id, s.user_id, s.benefits, ev.periodEnd!);
        outcome = 'paid';
        const email = s.user_id ? (await tx.query<{ email: string | null }>('SELECT email FROM users WHERE id=$1', [s.user_id])).rows[0]?.email : null;
        if (email) mail = { to: email, subject: `Your ${config.brandName} receipt ${ins.rows[0].receipt_no}`, text: receiptText({ receiptNo: ins.rows[0].receipt_no, description: `${s.plan_name}`, amountMinor: ev.amountMinor!, currency: ev.currency!, periodStart: ev.periodStart!, periodEnd: ev.periodEnd!, testMode: provider.testMode }) };
      } else outcome = 'duplicate payment';
    } else if (ev.type === 'invoice.payment_failed') {
      await tx.query(`INSERT INTO payments(user_id,subscription_id,provider,provider_ref,description,amount_minor,currency,status,test_mode) VALUES ($1,$2,$3,$4,$5,$6,$7,'failed',$8) ON CONFLICT DO NOTHING`,
        [s.user_id, s.id, providerId, ev.paymentRef, `${s.plan_name} renewal`, ev.amountMinor ?? 0, ev.currency ?? 'INR', provider.testMode]);
      if (s.status === 'pending') { await tx.query("UPDATE subscriptions SET status='expired', canceled_at=now() WHERE id=$1", [s.id]); outcome = 'checkout failed'; }
      else {
        const grace = new Date(Math.max(Date.now(), new Date(s.current_period_end ?? Date.now()).getTime()) + GRACE_DAYS * 86_400_000);
        await tx.query("UPDATE subscriptions SET status='past_due', grace_until=$2 WHERE id=$1", [s.id, grace]);
        await setBenefits(tx, s.id, s.user_id, s.benefits, grace.toISOString());
        outcome = 'past due';
      }
    } else if (ev.type === 'subscription.canceled') {
      await tx.query("UPDATE subscriptions SET status='canceled', canceled_at=now() WHERE id=$1", [s.id]);
      await tx.query('UPDATE entitlements SET ends_at=now() WHERE subscription_id=$1 AND (ends_at IS NULL OR ends_at > now())', [s.id]);
      outcome = 'canceled';
    } else if (ev.type === 'refund.succeeded') {
      outcome = 'refund recorded'; // the refund itself is booked when it is issued (see refundPayment)
    }
    await tx.query('UPDATE payment_events SET outcome=$3 WHERE provider=$1 AND event_id=$2', [providerId, ev.id, outcome]);
    return { outcome, mail };
  });
  if (out.mail) await sendMail(db, { template: 'receipt', ...out.mail });
  return { outcome: out.outcome };
}

/** A one-off shop order paid or failed at the provider: book the payment once and deliver the item once. */
async function orderEvent(tx: pg.PoolClient, providerId: string, testMode: boolean, ev: ProviderEvent): Promise<string> {
  const o = (await tx.query(`SELECT sp.*, si.name, si.kind, si.cosmetic_item_id, si.consumable, si.quantity FROM shop_purchases sp JOIN shop_items si ON si.id=sp.item_id
    WHERE sp.provider=$1 AND sp.provider_ref=$2 FOR UPDATE OF sp`, [providerId, ev.orderRef])).rows[0];
  if (!o) return storeOrderEvent(tx, providerId, testMode, ev);
  if (o.status !== 'pending') return 'duplicate payment';
  if (ev.type === 'order.failed') { await tx.query("UPDATE shop_purchases SET status='failed' WHERE id=$1", [o.id]); return 'order failed'; }
  if (ev.type !== 'order.paid') return 'ignored';
  const now = new Date().toISOString();
  await tx.query(`INSERT INTO payments(user_id,purchase_id,provider,provider_ref,description,amount_minor,currency,status,receipt_no,period_start,period_end,test_mode)
    VALUES ($1,$2,$3,$4,$5,$6,$7,'succeeded','JL-' || nextval('receipt_seq'),$8,$8,$9) ON CONFLICT (provider, provider_ref) DO NOTHING`,
    [o.user_id, o.id, providerId, ev.paymentRef, o.name, ev.amountMinor, ev.currency, now, testMode]);
  if (o.user_id) await deliverItem(tx, o.user_id, o, 'money', o.id);
  await tx.query("UPDATE shop_purchases SET status='completed' WHERE id=$1", [o.id]);
  return 'paid';
}

/** Marketplace orders (MKT-001..004): book the payment once, then grant and split the revenue once. */
async function storeOrderEvent(tx: pg.PoolClient, providerId: string, testMode: boolean, ev: ProviderEvent): Promise<string> {
  const o = (await tx.query(`SELECT so.*, COALESCE(p.title, b.title) AS title FROM store_orders so LEFT JOIN store_products p ON p.id=so.product_id LEFT JOIN store_bundles b ON b.id=so.bundle_id
    WHERE so.provider=$1 AND so.provider_ref=$2 FOR UPDATE OF so`, [providerId, ev.orderRef])).rows[0];
  if (!o) return 'unknown order';
  if (o.status !== 'pending') return 'duplicate payment';
  if (ev.type === 'order.failed') { await tx.query("UPDATE store_orders SET status='failed' WHERE id=$1", [o.id]); return 'order failed'; }
  if (ev.type !== 'order.paid') return 'ignored';
  if (ev.amountMinor !== o.amount_minor || ev.currency !== o.currency) return 'amount mismatch';
  const now = new Date().toISOString();
  await tx.query(`INSERT INTO payments(user_id,store_order_id,provider,provider_ref,description,amount_minor,currency,status,receipt_no,period_start,period_end,test_mode)
    VALUES ($1,$2,$3,$4,$5,$6,$7,'succeeded','JL-' || nextval('receipt_seq'),$8,$8,$9) ON CONFLICT (provider, provider_ref) DO NOTHING`,
    [o.user_id, o.id, providerId, ev.paymentRef, o.title, ev.amountMinor, ev.currency, now, testMode]);
  await fulfilStoreOrder(tx, o.id);
  return 'paid';
}

async function setBenefits(tx: pg.PoolClient, subId: string, userId: string | null, benefits: string[], until: string) {
  if (!userId) return;
  for (const b of benefits) {
    const up = await tx.query('UPDATE entitlements SET ends_at=$3 WHERE subscription_id=$1 AND benefit=$2', [subId, b, until]);
    if (!up.rowCount) await tx.query("INSERT INTO entitlements(user_id,benefit,source,subscription_id,ends_at) VALUES ($1,$2,'subscription',$3,$4)", [userId, b, subId, until]);
  }
}

export function money(minor: number, currency: string) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(minor / 100);
}

export function receiptText(r: { receiptNo: string; description: string; amountMinor: number; currency: string; periodStart: string; periodEnd: string; testMode: boolean; refundedMinor?: number }) {
  return [
    r.testMode ? 'TEST MODE: no money was charged.' : '',
    `${config.brandName} receipt ${r.receiptNo}`,
    `${r.description}`,
    r.periodStart === r.periodEnd ? `Date: ${r.periodStart.slice(0, 10)}` : `Period: ${r.periodStart.slice(0, 10)} to ${r.periodEnd.slice(0, 10)}`,
    `Amount: ${money(r.amountMinor, r.currency)}`,
    r.refundedMinor ? `Refunded: ${money(r.refundedMinor, r.currency)}` : '',
    r.periodStart === r.periodEnd ? '' : 'You can cancel any time from your account. Benefits last until the end of the paid period.',
  ].filter(Boolean).join('\n');
}

/** Ends subscriptions that were cancelled at period end or stayed unpaid past the grace period. */
export async function expireSubscriptions(db: pg.Pool) {
  const r = await db.query(`UPDATE subscriptions SET status='expired', canceled_at=COALESCE(canceled_at, now())
    WHERE (status='active' AND cancel_at_period_end AND current_period_end <= now()) OR (status='past_due' AND grace_until <= now()) RETURNING id`);
  return r.rowCount ?? 0;
}

/** The test provider renews due subscriptions (a real provider does this on its side and sends invoice.paid). */
export async function renewTestSubscriptions(db: pg.Pool) {
  const due = await db.query<{ id: string }>("SELECT id FROM subscriptions WHERE provider='test' AND status='active' AND NOT cancel_at_period_end AND current_period_end <= now() + interval '1 hour'");
  for (const s of due.rows) await testCharge(db, s.id, 'pay');
  return due.rowCount ?? 0;
}

/** The test provider settles a one-off order. */
/** The test provider settles a marketplace order. */
export async function testStoreOrder(db: pg.Pool, orderId: string, outcome: 'pay' | 'decline') {
  const o = (await db.query("SELECT provider_ref, amount_minor, currency FROM store_orders WHERE id=$1 AND provider='test'", [orderId])).rows[0];
  if (!o) throw new Error('No such test order');
  return emitTestEvent(db, { type: outcome === 'pay' ? 'order.paid' : 'order.failed', orderRef: o.provider_ref, paymentRef: `test_spay_${randomUUID().slice(0, 18)}`, amountMinor: o.amount_minor, currency: o.currency });
}

export async function testOrder(db: pg.Pool, purchaseId: string, outcome: 'pay' | 'decline') {
  const o = (await db.query("SELECT sp.provider_ref, si.price_minor, si.currency FROM shop_purchases sp JOIN shop_items si ON si.id=sp.item_id WHERE sp.id=$1 AND sp.provider='test'", [purchaseId])).rows[0];
  if (!o) throw new Error('No such test order');
  return emitTestEvent(db, { type: outcome === 'pay' ? 'order.paid' : 'order.failed', orderRef: o.provider_ref, paymentRef: `test_opay_${randomUUID().slice(0, 18)}`, amountMinor: o.price_minor, currency: o.currency });
}
