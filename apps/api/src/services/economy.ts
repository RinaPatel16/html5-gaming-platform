import type pg from 'pg';
import { z } from 'zod';
import { grantItem } from './liveops';

type Db = pg.Pool | pg.PoolClient;

/** Coin and gifting rules (GAM-009, GAM-012), admin-configurable under the 'economy' setting. */
export const economyRulesSchema = z.object({
  coinsPerQuest: z.number().int().min(0).max(100),
  dailyEarnCap: z.number().int().min(0).max(1000),
  giftsPerDay: z.number().int().min(0).max(20),
});
export type EconomyRules = z.infer<typeof economyRulesSchema>;
export const DEFAULT_ECONOMY: EconomyRules = { coinsPerQuest: 10, dailyEarnCap: 60, giftsPerDay: 3 };

export async function economyRules(db: Db): Promise<EconomyRules> {
  const r = await db.query<{ value: unknown }>("SELECT value FROM settings WHERE key='economy'");
  const p = economyRulesSchema.safeParse(r.rows[0]?.value);
  return p.success ? p.data : DEFAULT_ECONOMY;
}

export async function flag(db: Db, key: string) {
  return !!(await db.query<{ enabled: boolean }>('SELECT enabled FROM feature_flags WHERE key=$1', [key])).rows[0]?.enabled;
}

export async function coinBalance(db: Db, userId: string) {
  const r = await db.query<{ earned: string; purchased: string }>(`SELECT coalesce(sum(amount) FILTER (WHERE origin='earned'),0) AS earned, coalesce(sum(amount) FILTER (WHERE origin='purchased'),0) AS purchased FROM coin_ledger WHERE user_id=$1`, [userId]);
  const earned = Number(r.rows[0]!.earned), purchased = Number(r.rows[0]!.purchased);
  return { earned, purchased, total: earned + purchased };
}

/**
 * Earn coins once per idempotency key, within the daily cap. Only while the 'coins' flag is on.
 * Coins have no cash value: they can't be bought, sold, transferred or withdrawn.
 */
export async function awardCoins(tx: pg.PoolClient, userId: string, amount: number, reason: string, key: string): Promise<number> {
  if (amount <= 0 || !(await flag(tx, 'coins'))) return 0;
  const u = (await tx.query<{ kind: string }>('SELECT kind FROM users WHERE id=$1 FOR NO KEY UPDATE', [userId])).rows[0];
  if (!u || u.kind === 'guest') return 0;
  const rules = await economyRules(tx);
  const today = Number((await tx.query<{ n: string }>("SELECT coalesce(sum(amount),0) AS n FROM coin_ledger WHERE user_id=$1 AND amount > 0 AND origin='earned' AND created_at >= date_trunc('day', now())", [userId])).rows[0]!.n);
  const give = Math.min(amount, Math.max(0, rules.dailyEarnCap - today));
  if (give <= 0) return 0;
  const ins = await tx.query("INSERT INTO coin_ledger(user_id,amount,origin,reason,idempotency_key) VALUES ($1,$2,'earned',$3,$4) ON CONFLICT (idempotency_key) DO NOTHING", [userId, give, reason, key]);
  return ins.rowCount ? give : 0;
}

/** Spend coins atomically (earned coins first). Throws 'insufficient' when the balance is too low. */
export async function spendCoins(tx: pg.PoolClient, userId: string, amount: number, reason: string, key: string) {
  // FOR NO KEY UPDATE, not FOR UPDATE: concurrent purchases already hold a key-share lock on this row from their own inserts, and FOR UPDATE would deadlock with them.
  await tx.query('SELECT 1 FROM users WHERE id=$1 FOR NO KEY UPDATE', [userId]);
  const bal = await coinBalance(tx, userId);
  if (bal.total < amount) throw new Error('insufficient');
  const fromEarned = Math.min(amount, bal.earned);
  if (fromEarned > 0) await tx.query("INSERT INTO coin_ledger(user_id,amount,origin,reason,idempotency_key) VALUES ($1,$2,'earned',$3,$4)", [userId, -fromEarned, reason, `${key}:e`]);
  if (amount - fromEarned > 0) await tx.query("INSERT INTO coin_ledger(user_id,amount,origin,reason,idempotency_key) VALUES ($1,$2,'purchased',$3,$4)", [userId, -(amount - fromEarned), reason, `${key}:p`]);
}

export type Origin = 'earned' | 'coins' | 'money' | 'gift';
interface ShopItem { id: string; kind: 'cosmetic' | 'consumable'; cosmetic_item_id: string | null; consumable: string | null; quantity: number }

/** Deliver a shop item to its owner, once per purchase. */
export async function deliverItem(tx: pg.PoolClient, userId: string, item: ShopItem, origin: Origin, purchaseId: string) {
  if (item.kind === 'cosmetic') {
    await grantItem(tx, userId, item.cosmetic_item_id!, `shop:${purchaseId}`);
    await tx.query('UPDATE user_items SET origin=$3 WHERE user_id=$1 AND item_id=$2', [userId, item.cosmetic_item_id, origin]);
  } else {
    await tx.query(`INSERT INTO user_consumables(user_id,consumable,origin,quantity) VALUES ($1,$2,$3,$4)
      ON CONFLICT (user_id,consumable,origin) DO UPDATE SET quantity=user_consumables.quantity+$4`, [userId, item.consumable, origin, item.quantity]);
  }
}

/** Undo a refunded money purchase: the cosmetic goes, and any unused consumables from it are taken back. */
export async function revokePurchase(tx: pg.PoolClient, purchaseId: string) {
  const p = (await tx.query(`SELECT sp.*, si.kind, si.cosmetic_item_id, si.consumable, si.quantity FROM shop_purchases sp JOIN shop_items si ON si.id=sp.item_id WHERE sp.id=$1 FOR UPDATE OF sp`, [purchaseId])).rows[0];
  if (!p || p.status !== 'completed') return;
  const owner = p.gift_to ?? p.user_id;
  if (owner) {
    if (p.kind === 'cosmetic') {
      await tx.query("DELETE FROM user_items WHERE user_id=$1 AND item_id=$2 AND origin='money'", [owner, p.cosmetic_item_id]);
      await tx.query('UPDATE users SET equipped_frame=CASE WHEN equipped_frame=$2 THEN NULL ELSE equipped_frame END, equipped_title=CASE WHEN equipped_title=$2 THEN NULL ELSE equipped_title END WHERE id=$1', [owner, p.cosmetic_item_id]);
    } else {
      await tx.query("UPDATE user_consumables SET quantity=greatest(0, quantity-$3) WHERE user_id=$1 AND consumable=$2 AND origin='money'", [owner, p.consumable, p.quantity]);
    }
  }
  await tx.query("UPDATE shop_purchases SET status='refunded' WHERE id=$1", [purchaseId]);
}

/** Days covered by a streak shield (MON-006), for the streak calculation. */
export async function shieldedDays(db: Db, userId: string): Promise<Set<string>> {
  const r = await db.query<{ target: string }>("SELECT target FROM consumable_uses WHERE user_id=$1 AND consumable='streak-shield'", [userId]);
  return new Set(r.rows.map((x) => x.target));
}
