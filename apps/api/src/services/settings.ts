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

export async function loadSettings(db: pg.Pool): Promise<void> {
  try {
    const r = await db.query<{ value: unknown }>("SELECT value FROM settings WHERE key='badges'");
    const parsed = badgeRulesSchema.safeParse(r.rows[0]?.value);
    if (parsed.success) badgeRules = parsed.data;
  } catch { /* table may not exist before migrations; keep defaults */ }
}

/** Refresh periodically so every API instance picks up admin changes. */
export function startSettingsRefresh(db: pg.Pool, everyMs = 60_000) {
  void loadSettings(db);
  const t = setInterval(() => { void loadSettings(db); }, everyMs);
  t.unref();
  return t;
}
