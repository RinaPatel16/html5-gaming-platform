import type pg from 'pg';

/** Benefits a player can hold (MON-003). Each one is enforced in code where it applies. */
export const BENEFITS = ['ad-free', 'extra-save-slots', 'premium-cosmetics', 'detailed-stats', 'subscriber-games'] as const;
export type Benefit = (typeof BENEFITS)[number];

/** True while the player holds the benefit (an entitlement whose window covers now). */
export async function hasBenefit(db: pg.Pool | pg.PoolClient, userId: string, benefit: Benefit): Promise<boolean> {
  const r = await db.query('SELECT 1 FROM entitlements WHERE user_id=$1 AND benefit=$2 AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now()) LIMIT 1', [userId, benefit]);
  return (r.rowCount ?? 0) > 0;
}

export async function benefitsOf(db: pg.Pool | pg.PoolClient, userId: string): Promise<Benefit[]> {
  const r = await db.query<{ benefit: Benefit }>('SELECT DISTINCT benefit FROM entitlements WHERE user_id=$1 AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now()) ORDER BY benefit', [userId]);
  return r.rows.map((x) => x.benefit);
}
