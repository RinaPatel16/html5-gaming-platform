import type pg from 'pg';
import { z } from 'zod';

/** Badge thresholds (DIS-034). Kept in memory for the synchronous card mapper; refreshed from the DB. */
export const badgeRulesSchema = z.object({
  newDays: z.number().int().min(0).max(365),
  updatedDays: z.number().int().min(0).max(365),
  trendingMinPlays7d: z.number().int().min(1).max(1_000_000),
});
export type BadgeRules = z.infer<typeof badgeRulesSchema>;
export let badgeRules: BadgeRules = { newDays: 30, updatedDays: 14, trendingMinPlays7d: 100 };

/** Reward rules (GAM-013). XP only: never cash, never transferable. */
export const rewardRulesSchema = z.object({
  sessionXp: z.number().int().min(0).max(1000),
  practiceXp: z.number().int().min(0).max(1000),
  dailyXp: z.number().int().min(0).max(1000),
  sessionsPerDay: z.number().int().min(0).max(1000),
  visitXp: z.number().int().min(0).max(1000),
  featuredBonusXp: z.number().int().min(0).max(1000),
  questXpMultiplier: z.number().min(0).max(10),
  referralXp: z.number().int().min(0).max(5000),
  referralMonthlyCap: z.number().int().min(0).max(100),
  referralGamesNeeded: z.number().int().min(1).max(50),
});
export type RewardRules = z.infer<typeof rewardRulesSchema>;
export let rewardRules: RewardRules = { sessionXp: 10, practiceXp: 5, dailyXp: 25, sessionsPerDay: 50, visitXp: 5, featuredBonusXp: 25, questXpMultiplier: 1, referralXp: 100, referralMonthlyCap: 10, referralGamesNeeded: 3 };

export async function loadSettings(db: pg.Pool): Promise<void> {
  try {
    const r = await db.query<{ key: string; value: unknown }>("SELECT key, value FROM settings WHERE key IN ('badges','rewards')");
    for (const row of r.rows) {
      if (row.key === 'badges') { const p = badgeRulesSchema.safeParse(row.value); if (p.success) badgeRules = p.data; }
      if (row.key === 'rewards') { const p = rewardRulesSchema.safeParse(row.value); if (p.success) rewardRules = p.data; }
    }
  } catch { /* table may not exist before migrations; keep defaults */ }
}

/** Refresh periodically so every API instance picks up admin changes. */
export function startSettingsRefresh(db: pg.Pool, everyMs = 60_000) {
  void loadSettings(db);
  const t = setInterval(() => { void loadSettings(db); }, everyMs);
  t.unref();
  return t;
}
