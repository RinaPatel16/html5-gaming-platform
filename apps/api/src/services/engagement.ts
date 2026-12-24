import { createHmac, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type pg from 'pg';
import { awardCoins, economyRules, shieldedDays } from './economy';
import { config } from '../config';
import { ACHIEVEMENTS } from '../catalogue';
import { awardXp, unlockAchievement } from './rewards';
import { rewardRules } from './settings';

type Db = pg.Pool | pg.PoolClient;
export type QuestPeriod = 'daily' | 'weekly' | 'monthly';

/** Quest goals are measured from finished sessions in the period, so progress can't be faked or double-counted. */
export type QuestGoal =
  | { type: 'finish'; n: number }                       // finish N games (any mode)
  | { type: 'distinct'; n: number }                     // play N different games
  | { type: 'verified'; n: number }                     // N replay-verified or checked runs without hints
  | { type: 'daily'; n: number }                        // N daily challenges
  | { type: 'game'; n: number; game: string };          // finish N runs of one game
export interface Quest { id: string; period: QuestPeriod; title: string; goal: QuestGoal; xp: number }

export const QUEST_POOL: Quest[] = [
  { id: 'd-finish-3', period: 'daily', title: 'Finish 3 games', goal: { type: 'finish', n: 3 }, xp: 15 },
  { id: 'd-distinct-2', period: 'daily', title: 'Play 2 different games', goal: { type: 'distinct', n: 2 }, xp: 15 },
  { id: 'd-daily-1', period: 'daily', title: 'Complete a daily challenge', goal: { type: 'daily', n: 1 }, xp: 20 },
  { id: 'd-verified-2', period: 'daily', title: 'Set 2 confirmed scores without hints', goal: { type: 'verified', n: 2 }, xp: 15 },
  { id: 'd-sums-2', period: 'daily', title: 'Run 2 Sprint Sums sprints', goal: { type: 'game', n: 2, game: 'sprint-sums' }, xp: 15 },
  { id: 'd-bloom-1', period: 'daily', title: 'Clear a Pair Bloom board', goal: { type: 'game', n: 1, game: 'pair-bloom' }, xp: 10 },
  { id: 'w-finish-15', period: 'weekly', title: 'Finish 15 games this week', goal: { type: 'finish', n: 15 }, xp: 60 },
  { id: 'w-distinct-4', period: 'weekly', title: 'Try 4 different games this week', goal: { type: 'distinct', n: 4 }, xp: 50 },
  { id: 'w-daily-4', period: 'weekly', title: 'Complete 4 daily challenges this week', goal: { type: 'daily', n: 4 }, xp: 70 },
  { id: 'w-verified-10', period: 'weekly', title: 'Set 10 confirmed scores this week', goal: { type: 'verified', n: 10 }, xp: 60 },
  { id: 'm-finish-50', period: 'monthly', title: 'Finish 50 games this month', goal: { type: 'finish', n: 50 }, xp: 150 },
  { id: 'm-daily-15', period: 'monthly', title: 'Complete 15 daily challenges this month', goal: { type: 'daily', n: 15 }, xp: 200 },
  { id: 'm-distinct-5', period: 'monthly', title: 'Play all five originals this month', goal: { type: 'distinct', n: 5 }, xp: 120 },
];
const PER_PERIOD: Record<QuestPeriod, number> = { daily: 3, weekly: 2, monthly: 2 };

const isoDate = (d: Date) => d.toISOString().slice(0, 10);
export function utcDay(now = new Date()) { return isoDate(now); }

/** Period start (inclusive), end (exclusive) and a stable key. Weeks start on Monday (UTC). */
export function periodBounds(period: QuestPeriod, now = new Date()): { key: string; start: Date; end: Date } {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (period === 'daily') return { key: isoDate(d), start: d, end: new Date(d.getTime() + 86400_000) };
  if (period === 'weekly') {
    const start = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86400_000);
    return { key: `W${isoDate(start)}`, start, end: new Date(start.getTime() + 7 * 86400_000) };
  }
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  return { key: `M${isoDate(start).slice(0, 7)}`, start, end: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)) };
}

const rank = (s: string) => createHmac('sha256', config.dailySeedSecret).update(s).digest().readUInt32BE(0);

/** Everyone gets the same quests in a period; the rotation is unpredictable without the server secret. */
export function activeQuests(period: QuestPeriod, key: string): Quest[] {
  return QUEST_POOL.filter((q) => q.period === period).sort((a, b) => rank(`${key}:${a.id}`) - rank(`${key}:${b.id}`)).slice(0, PER_PERIOD[period]);
}

export async function progressOf(db: Db, userId: string, goal: QuestGoal, start: Date, end: Date): Promise<number> {
  const base = `FROM game_sessions s JOIN games g ON g.id=s.game_id WHERE s.user_id=$1 AND s.status='finished' AND s.finished_at >= $2 AND s.finished_at < $3`;
  const p = [userId, start, end];
  switch (goal.type) {
    case 'finish': return (await db.query(`SELECT count(*)::int AS n ${base}`, p)).rows[0].n;
    case 'distinct': return (await db.query(`SELECT count(DISTINCT s.game_id)::int AS n ${base}`, p)).rows[0].n;
    case 'verified': return (await db.query(`SELECT count(*)::int AS n ${base} AND NOT s.assisted AND s.integrity IN ('verified','plausible')`, p)).rows[0].n;
    case 'daily': return (await db.query(`SELECT count(*)::int AS n ${base} AND s.mode='daily'`, p)).rows[0].n;
    case 'game': return (await db.query(`SELECT count(*)::int AS n ${base} AND g.slug=$4`, [...p, goal.game])).rows[0].n;
  }
}

export interface QuestView extends Quest { periodKey: string; endsAt: string; progress: number; target: number; complete: boolean; claimed: boolean; xpReward: number }

export async function questsFor(db: Db, userId: string, now = new Date()): Promise<QuestView[]> {
  const out: QuestView[] = [];
  for (const period of ['daily', 'weekly', 'monthly'] as const) {
    const { key, start, end } = periodBounds(period, now);
    const claims = new Set((await db.query<{ quest_id: string }>('SELECT quest_id FROM quest_claims WHERE user_id=$1 AND period_key=$2', [userId, key])).rows.map((r) => r.quest_id));
    for (const q of activeQuests(period, key)) {
      const progress = await progressOf(db, userId, q.goal, start, end);
      out.push({ ...q, periodKey: key, endsAt: end.toISOString(), progress: Math.min(progress, q.goal.n), target: q.goal.n, complete: progress >= q.goal.n, claimed: claims.has(q.id), xpReward: Math.round(q.xp * rewardRules.questXpMultiplier) });
    }
  }
  return out;
}

/** Claim a completed quest once per period. Returns XP granted (0 if already claimed). */
export async function claimQuest(tx: pg.PoolClient, userId: string, questId: string, now = new Date()): Promise<{ xp: number; coins?: number } | { error: 'unknown' | 'incomplete' }> {
  const views = await questsFor(tx, userId, now);
  const q = views.find((v) => v.id === questId);
  if (!q) return { error: 'unknown' };
  if (!q.complete) return { error: 'incomplete' };
  const ins = await tx.query('INSERT INTO quest_claims(user_id,quest_id,period_key,xp) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [userId, q.id, q.periodKey, q.xpReward]);
  if (!ins.rowCount) return { xp: 0 };
  const xp = await awardXp(tx, userId, q.xpReward, 'quest', `quest:${userId}:${q.id}:${q.periodKey}`);
  // GAM-009: a few coins too, while coins are switched on.
  const coins = await awardCoins(tx, userId, (await economyRules(tx)).coinsPerQuest, 'quest', `coins:quest:${userId}:${q.id}:${q.periodKey}`);
  return { xp, coins };
}

/**
 * Play streak (GAM-005), deliberately non-punitive: a day you haven't played yet doesn't break anything,
 * and one missed day per 7 is forgiven. Nothing is ever taken away when a streak ends.
 */
export async function streakFor(db: Db, userId: string, now = new Date()): Promise<{ current: number; best: number; playedToday: boolean; graceUsed: boolean }> {
  const rows = await db.query<{ d: string }>(
    `SELECT DISTINCT to_char(finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS d FROM game_sessions WHERE user_id=$1 AND status='finished' AND finished_at > $2::timestamptz - interval '400 days'`, [userId, now]);
  const days = new Set(rows.rows.map((r) => r.d));
  const shields = await shieldedDays(db, userId); // MON-006: a streak shield covers a missed day
  const today = utcDay(now);
  const walk = (fromMs: number) => {
    let n = 0, lastGrace = -Infinity, graceUsed = false;
    for (let i = 0; i < 400; i++) {
      const d = isoDate(new Date(fromMs - i * 86400_000));
      if (days.has(d)) { n++; continue; }
      if (shields.has(d)) continue;
      if (n > 0 && i - lastGrace >= 7 && days.has(isoDate(new Date(fromMs - (i + 1) * 86400_000)))) { lastGrace = i; graceUsed = true; continue; }
      break;
    }
    return { n, graceUsed };
  };
  const todayMs = Date.parse(`${today}T00:00:00Z`);
  const playedToday = days.has(today);
  const cur = walk(playedToday ? todayMs : todayMs - 86400_000);
  // Best streak: longest run in the window using the same rules.
  let best = cur.n;
  for (const d of days) { const w = walk(Date.parse(`${d}T00:00:00Z`)); if (w.n > best) best = w.n; }
  return { current: cur.n, best, playedToday, graceUsed: cur.graceUsed };
}

/** Featured achievement of the day (GAM-008): unlocking it today earns a one-off bonus. */
export function featuredAchievement(date: string): string {
  const pool = ACHIEVEMENTS.filter((a) => a[1] !== null).map((a) => a[0]).sort();
  return pool.sort((a, b) => rank(`feat:${date}:${a}`) - rank(`feat:${date}:${b}`))[0]!;
}

/**
 * Unlock achievements for a finished run, pay the featured-achievement bonus once per day (GAM-008)
 * and send in-app notices. Returns the unlocked list and total XP granted.
 */
export async function grantAchievements(tx: pg.PoolClient, userId: string, sessionId: string, ids: string[], today: string) {
  const prefs = await prefsFor(tx, userId);
  const featured = featuredAchievement(today);
  const unlocked: { id: string; name: string; xp: number }[] = [];
  let xp = 0, featuredBonus = 0;
  for (const a of ids) {
    const u = await unlockAchievement(tx, userId, a, sessionId);
    if (!u) continue;
    unlocked.push(u); xp += u.xp;
    if (a === featured) { featuredBonus = await awardXp(tx, userId, rewardRules.featuredBonusXp, 'featured', `featured:${userId}:${today}`); xp += featuredBonus; }
    if (prefs.achievements) await notify(tx, userId, { kind: 'achievement', title: `Achievement unlocked: ${u.name}`, body: `+${u.xp} XP${a === featured && featuredBonus ? ` and a +${featuredBonus} XP featured bonus` : ''}`, link: '/profile', dedupeKey: `ach:${userId}:${a}` });
  }
  return { unlocked, xp, featuredBonus };
}

/** Weekly and monthly challenges (TRN-003): one game per period on a shared secret seed with its own board. */
export type EventPeriod = 'weekly' | 'monthly';
export function eventChallenge(period: EventPeriod, gameSlugs: string[], now = new Date()): { period: EventPeriod; key: string; start: string; endsAt: string; slug: string; seed: number } {
  const { key, start, end } = periodBounds(period, now);
  const slug = [...gameSlugs].sort((a, b) => rank(`${period}:${key}:${a}`) - rank(`${period}:${key}:${b}`))[0]!;
  return { period, key, start: isoDate(start), endsAt: end.toISOString(), slug, seed: rank(`${period}-seed:${key}:${slug}`) };
}

/** In-app notification; `dedupeKey` makes repeated events notify once. */
export async function notify(db: Db, userId: string, n: { kind: string; title: string; body?: string; link?: string; dedupeKey?: string }) {
  await db.query('INSERT INTO notifications(user_id,kind,title,body,link,dedupe_key) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (dedupe_key) DO NOTHING',
    [userId, n.kind, n.title.slice(0, 120), (n.body ?? '').slice(0, 500), n.link ?? null, n.dedupeKey ?? null]);
}

export const notificationPrefsSchema = z.object({
  challengeBeaten: z.boolean(),
  quests: z.boolean(),
  achievements: z.boolean(),
  referrals: z.boolean(),
  emailDigest: z.boolean(),        // weekly email summary; off by default (consent)
  push: z.boolean(),               // web push to browsers the player turned it on in; off by default (OPS-010)
  quietStart: z.number().int().min(0).max(23),
  quietEnd: z.number().int().min(0).max(23),
});
export type NotificationPrefs = z.infer<typeof notificationPrefsSchema>;
export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = { challengeBeaten: true, quests: true, achievements: true, referrals: true, emailDigest: false, push: false, quietStart: 22, quietEnd: 7 };

export async function prefsFor(db: Db, userId: string): Promise<NotificationPrefs> {
  const r = await db.query<{ prefs: unknown }>('SELECT prefs FROM notification_prefs WHERE user_id=$1', [userId]);
  const p = notificationPrefsSchema.partial().safeParse(r.rows[0]?.prefs ?? {});
  return { ...DEFAULT_NOTIFICATION_PREFS, ...(p.success ? p.data : {}) };
}

/** Quiet hours apply to email and push (in-app notices wait silently in the inbox). Hours are UTC until locale time zones ship. */
export function inQuietHours(prefs: NotificationPrefs, now = new Date()): boolean {
  const h = now.getUTCHours();
  if (prefs.quietStart === prefs.quietEnd) return false;
  return prefs.quietStart < prefs.quietEnd ? h >= prefs.quietStart && h < prefs.quietEnd : h >= prefs.quietStart || h < prefs.quietEnd;
}

/** Notify once when a quest becomes claimable. */
export async function notifyCompletedQuests(db: Db, userId: string, now = new Date()) {
  const prefs = await prefsFor(db, userId);
  if (!prefs.quests) return;
  for (const q of await questsFor(db, userId, now)) {
    if (q.complete && !q.claimed) await notify(db, userId, { kind: 'quest', title: `Quest complete: ${q.title}`, body: `Claim ${q.xpReward} XP on your quests page.`, link: '/quests', dedupeKey: `quest:${userId}:${q.id}:${q.periodKey}` });
  }
}

/* ---------- Referrals (GAM-010) ---------- */
export const REFERRAL_CODE = /^[a-z2-9]{8}$/;
const REF_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** A registered player's personal invite code, created on first request. Guests can't refer. */
export async function referralCodeFor(db: Db, userId: string): Promise<string> {
  const cur = await db.query<{ referral_code: string | null }>('SELECT referral_code FROM users WHERE id=$1', [userId]);
  if (cur.rows[0]?.referral_code) return cur.rows[0].referral_code;
  for (let i = 0; i < 5; i++) {
    const code = Array.from(randomBytes(8), (b) => REF_ALPHABET[b % REF_ALPHABET.length]).join('');
    const up = await db.query("UPDATE users SET referral_code=$2 WHERE id=$1 AND referral_code IS NULL AND NOT EXISTS (SELECT 1 FROM users WHERE referral_code=$2) RETURNING referral_code", [userId, code]);
    if (up.rowCount) return code;
    const again = await db.query<{ referral_code: string | null }>('SELECT referral_code FROM users WHERE id=$1', [userId]);
    if (again.rows[0]?.referral_code) return again.rows[0].referral_code;
  }
  throw new Error('Could not allocate a referral code');
}

/** Record who invited a new account. Silently ignores unknown codes and self-referral. */
export async function recordReferral(db: Db, referredId: string, code: string | undefined) {
  if (!code || !REFERRAL_CODE.test(code)) return;
  const ref = await db.query<{ id: string }>("SELECT id FROM users WHERE referral_code=$1 AND kind <> 'guest' AND deleted_at IS NULL", [code]);
  const referrer = ref.rows[0]?.id;
  if (!referrer || referrer === referredId) return;
  await db.query('INSERT INTO referrals(referred_id, referrer_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [referredId, referrer]);
}

/**
 * Reward the referrer once the invited player has a registered account and has finished enough confirmed games.
 * Capped per referrer per month so invites can't be farmed. XP only; nothing cash-like.
 */
export async function maybeRewardReferral(tx: pg.PoolClient, referredId: string) {
  const r = await tx.query<{ referrer_id: string }>(`SELECT r.referrer_id FROM referrals r JOIN users u ON u.id=r.referred_id
    WHERE r.referred_id=$1 AND r.rewarded_at IS NULL AND u.kind <> 'guest' FOR UPDATE OF r`, [referredId]);
  const referrer = r.rows[0]?.referrer_id;
  if (!referrer) return;
  const rules = rewardRules;
  const played = await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM game_sessions WHERE user_id=$1 AND status='finished' AND integrity IN ('verified','plausible')", [referredId]);
  if (played.rows[0]!.n < rules.referralGamesNeeded) return;
  const month = await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM referrals WHERE referrer_id=$1 AND rewarded_at >= date_trunc('month', now())", [referrer]);
  await tx.query('UPDATE referrals SET rewarded_at=now() WHERE referred_id=$1', [referredId]);
  if (month.rows[0]!.n >= rules.referralMonthlyCap) return; // counted as rewarded, but no XP beyond the cap
  const xp = await awardXp(tx, referrer, rules.referralXp, 'referral', `referral:${referredId}`);
  if (xp && (await prefsFor(tx, referrer)).referrals) {
    await notify(tx, referrer, { kind: 'referral', title: 'Your invite paid off', body: `A friend you invited is playing. +${xp} XP.`, link: '/profile', dedupeKey: `referral:${referredId}` });
  }
}
