import type pg from 'pg';

/**
 * Marketplace money logic (MKT-003..005). All amounts are integer minor units. A paid order is split into revenue
 * lines per studio under the contract version in force at the time of sale; refunds add negative lines; settlement
 * groups available lines into payouts. In test mode no money ever moves.
 */
export const MAX_PWYW_MULTIPLE = 100; // pay what you want: at most 100 times the minimum (and at most the cap below)
export const MAX_ORDER_MINOR = 10_000_00;

export function split(gross: number, platformShareBp: number) {
  const platform = Math.round((gross * platformShareBp) / 10_000);
  return { platform, creator: gross - platform };
}

/** Shares of a bundle price per item. Shares are basis points that add up to 10,000; the last item takes any rounding. */
export function bundleShares(total: number, items: { productId: string; shareBp: number }[]) {
  let left = total;
  return items.map((it, i) => {
    const amount = i === items.length - 1 ? left : Math.floor((total * it.shareBp) / 10_000);
    left -= amount;
    return { productId: it.productId, amount };
  });
}

export async function activeContract(db: pg.Pool | pg.PoolClient, studioId: string) {
  return (await db.query<{ id: string; version: number; platform_share_bp: number; hold_days: number }>("SELECT id, version, platform_share_bp, hold_days FROM revenue_contracts WHERE studio_id=$1 AND status='accepted'", [studioId])).rows[0] ?? null;
}

/** After payment: grant the products and book revenue lines. Runs inside the payment event's transaction. */
export async function fulfilStoreOrder(tx: pg.PoolClient, orderId: string) {
  const o = (await tx.query('SELECT * FROM store_orders WHERE id=$1', [orderId])).rows[0];
  const parts: { productId: string; amount: number }[] = o.product_id
    ? [{ productId: o.product_id, amount: o.amount_minor }]
    : bundleShares(o.amount_minor, (await tx.query<{ product_id: string; share_bp: number }>('SELECT product_id, share_bp FROM store_bundle_items WHERE bundle_id=$1 ORDER BY product_id', [o.bundle_id])).rows.map((r) => ({ productId: r.product_id, shareBp: r.share_bp })));
  for (const p of parts) {
    if (o.user_id) await tx.query('INSERT INTO store_entitlements(user_id,product_id,order_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [o.user_id, p.productId, o.id]);
    if (p.amount <= 0) continue;
    const studio = (await tx.query<{ studio_id: string }>('SELECT studio_id FROM store_products WHERE id=$1', [p.productId])).rows[0]!.studio_id;
    const c = await activeContract(tx, studio);
    if (!c) throw new Error(`No accepted revenue contract for studio ${studio}`);
    const s = split(p.amount, c.platform_share_bp);
    await tx.query(`INSERT INTO revenue_lines(order_id,studio_id,product_id,contract_id,gross_minor,platform_minor,creator_minor,currency,available_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now() + make_interval(days => $9))`, [o.id, studio, p.productId, c.id, p.amount, s.platform, s.creator, o.currency, c.hold_days]);
  }
  await tx.query("UPDATE store_orders SET status='paid', paid_at=now() WHERE id=$1", [o.id]);
}

/** A refund reverses the order's revenue in proportion (under the same contracts); a full refund removes what it granted. */
export async function reverseStoreOrder(tx: pg.PoolClient, orderId: string, refundMinor: number, full: boolean) {
  const o = (await tx.query('SELECT amount_minor FROM store_orders WHERE id=$1 FOR UPDATE', [orderId])).rows[0];
  const lines = (await tx.query("SELECT * FROM revenue_lines WHERE order_id=$1 AND kind='sale' ORDER BY id", [orderId])).rows;
  let left = refundMinor;
  for (const [i, l] of lines.entries()) {
    const gross = i === lines.length - 1 ? left : Math.round((l.gross_minor * refundMinor) / o.amount_minor);
    left -= gross;
    const platform = Math.round((l.platform_minor * gross) / l.gross_minor);
    await tx.query(`INSERT INTO revenue_lines(order_id,studio_id,product_id,contract_id,gross_minor,platform_minor,creator_minor,currency,kind,available_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'refund',now())`, [orderId, l.studio_id, l.product_id, l.contract_id, -gross, -platform, -(gross - platform), l.currency]);
  }
  await tx.query("UPDATE store_orders SET status=$2 WHERE id=$1", [orderId, full ? 'refunded' : 'partially_refunded']);
  if (full) await tx.query('DELETE FROM store_entitlements WHERE order_id=$1', [orderId]);
}

/**
 * Settlement up to a date: each studio's lines that are past their hold are grouped into one payout. A studio whose
 * total is not positive (refunds larger than sales) carries its lines to the next settlement.
 */
export async function settle(tx: pg.PoolClient, periodEnd: string, actorId: string | null = null) {
  const due = (await tx.query<{ studio_id: string; currency: string; total: number; n: number }>(`SELECT studio_id, currency, sum(creator_minor)::int AS total, count(*)::int AS n
    FROM revenue_lines WHERE payout_id IS NULL AND available_at < ($1::date + 1) GROUP BY studio_id, currency`, [periodEnd])).rows;
  const made: { studioId: string; amountMinor: number; lines: number }[] = [];
  for (const d of due) {
    if (d.total <= 0) continue;
    const p = (await tx.query<{ id: string }>(`INSERT INTO payouts(studio_id,period_end,amount_minor,currency,lines,created_by) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (studio_id, period_end) DO NOTHING RETURNING id`, [d.studio_id, periodEnd, d.total, d.currency, d.n, actorId])).rows[0];
    if (!p) continue;
    await tx.query('UPDATE revenue_lines SET payout_id=$3 WHERE payout_id IS NULL AND studio_id=$1 AND currency=$4 AND available_at < ($2::date + 1)', [d.studio_id, periodEnd, p.id, d.currency]);
    made.push({ studioId: d.studio_id, amountMinor: d.total, lines: d.n });
  }
  return made;
}

/** Paid games (MKT-001): with the marketplace on, a listed game with a price needs to be owned to play. */
export async function gameNeedsPurchase(db: pg.Pool | pg.PoolClient, userId: string, gameId: string) {
  const on = (await db.query("SELECT enabled FROM feature_flags WHERE key='marketplace'")).rows[0]?.enabled;
  if (!on) return null;
  const p = (await db.query<{ id: string; title: string }>("SELECT id, title FROM store_products WHERE game_id=$1 AND status='listed' AND price_minor > 0", [gameId])).rows[0];
  if (!p) return null;
  const owned = await db.query('SELECT 1 FROM store_entitlements WHERE user_id=$1 AND product_id=$2', [userId, p.id]);
  return owned.rowCount ? null : p;
}
