import type pg from 'pg';

export function levelForXp(xp: number): { level: number; current: number; next: number } {
  // Level n starts at 50 * (n-1)^2 XP: 1→0, 2→50, 3→200, 4→450 ...
  const level = Math.floor(Math.sqrt(Math.max(0, xp) / 50)) + 1;
  return { level, current: 50 * (level - 1) ** 2, next: 50 * level ** 2 };
}

/** Idempotent, atomic XP award. Returns the amount actually granted (0 if the key was already used). */
export async function awardXp(tx: pg.PoolClient, userId: string, amount: number, reason: string, idempotencyKey: string): Promise<number> {
  if (amount <= 0) return 0;
  const ins = await tx.query("INSERT INTO reward_ledger(user_id,kind,amount,reason,idempotency_key) VALUES ($1,'xp',$2,$3,$4) ON CONFLICT (idempotency_key) DO NOTHING", [userId, amount, reason, idempotencyKey]);
  if (!ins.rowCount) return 0;
  await tx.query('UPDATE users SET xp = xp + $2 WHERE id=$1', [userId, amount]);
  return amount;
}

export async function rewardedSessionsToday(tx: pg.PoolClient, userId: string): Promise<number> {
  const r = await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM reward_ledger WHERE user_id=$1 AND reason='session' AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'", [userId]);
  return r.rows[0]?.n ?? 0;
}

/** Unlock an achievement once; grants its XP idempotently. Returns true if newly unlocked. */
export async function unlockAchievement(tx: pg.PoolClient, userId: string, achievementId: string, sessionId: string): Promise<{ id: string; name: string; xp: number } | null> {
  const ins = await tx.query('INSERT INTO user_achievements(user_id,achievement_id,session_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [userId, achievementId, sessionId]);
  if (!ins.rowCount) return null;
  const a = await tx.query<{ id: string; name: string; xp: number }>('SELECT id, name, xp FROM achievements WHERE id=$1', [achievementId]);
  const row = a.rows[0];
  if (!row) return null;
  await awardXp(tx, userId, row.xp, 'achievement', `ach:${userId}:${achievementId}`);
  return row;
}

/** Server-derived achievement rules. Only verified/plausible facts computed by the server are used. */
export function achievementsFor(gameSlug: string, facts: Record<string, number>, ctx: { integrity: string; assisted: boolean; mode: string }): string[] {
  const out = ['first-play'];
  if (ctx.mode === 'daily') out.push('daily-debut');
  if (ctx.integrity === 'unverified') return out;
  const f = (k: string) => facts[k] ?? 0;
  switch (gameSlug) {
    case 'glowworm':
      if (f('orbs') >= 20) out.push('glowworm-20');
      if (f('bonus') >= 1) out.push('glowworm-bonus');
      break;
    case 'pair-bloom':
      if (f('done') && f('misses') === 0 && !ctx.assisted) out.push('pairbloom-perfect');
      if (f('done') && f('garden')) out.push('pairbloom-garden');
      break;
    case 'sprint-sums':
      if (f('bestStreak') >= 10) out.push('sprintsums-streak10');
      if (f('correct') >= 30) out.push('sprintsums-30');
      break;
    case 'reflex-lab':
      if (f('averageMs') > 0 && f('averageMs') < 250) out.push('reflex-sub250');
      break;
    case 'prism-breaker':
      if (f('levelsCleared') >= 1) out.push('prism-level2');
      break;
    case 'mine-meadow':
      if (f('won')) out.push('meadow-clear');
      if (f('won') && f('large') && f('seconds') < 300) out.push('meadow-swift');
      break;
    case 'orchard-merge':
      if (f('best') >= 7) out.push('orchard-apple');
      if (f('best') >= 9) out.push('orchard-golden');
      break;
    case 'number-garden':
      if (f('solved')) out.push('garden-bloom');
      if (f('solved') && f('tricky') && f('slips') === 0) out.push('garden-flawless');
      break;
    case 'word-weave':
      if (f('longest') >= 6) out.push('weave-six');
      break;
    case 'pop-drift':
      if (f('cleared')) out.push('drift-clear');
      break;
    case 'trail-runner':
      if (f('distance') >= 1000) out.push('trail-1000');
      break;
    case 'lane-dodge':
      if (f('seconds') >= 60) out.push('lane-minute');
      break;
    case 'cross-and-ring':
      if (f('wins') >= 1) out.push('cross-win');
      if (f('hardUnbeaten')) out.push('cross-unbeaten');
      break;
    case 'tower-tactics':
      if (f('won')) out.push('tower-win');
      if (f('won') && f('hard')) out.push('tower-hard');
      break;
    case 'stack-four':
      if (f('won')) out.push('stack-win');
      if (f('won') && f('hard')) out.push('stack-hard');
      break;
  }
  return out;
}
