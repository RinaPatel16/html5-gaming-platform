import { Router, type Request } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requireRole, requireUser } from '../auth';
import { withTx } from '../db';
import { conflict, notFound, parse, rateLimit } from '../http';
import { awardXp } from '../services/rewards';
import { hasBenefit } from '../services/entitlements';

export const FORMATS = ['banner', 'native', 'interstitial', 'rewarded'] as const;
type Format = (typeof FORMATS)[number];

/** Admin-configurable ad rules (MON-001/MON-002/MON-007). Stored in settings under 'ads'. */
export const adRulesSchema = z.object({
  bannerPerHour: z.number().int().min(0).max(60),
  nativePerHour: z.number().int().min(0).max(60),
  interstitialMinGapMinutes: z.number().int().min(1).max(240),
  interstitialPerDay: z.number().int().min(0).max(50),
  rewardedPerDay: z.number().int().min(0).max(20),
  rewardedXp: z.number().int().min(0).max(200),
  minViewSeconds: z.number().int().min(5).max(60),
  maxImpressionsPerMinute: z.number().int().min(1).max(120),
  minClickDelayMs: z.number().int().min(0).max(10_000),
});
export type AdRules = z.infer<typeof adRulesSchema>;
export const DEFAULT_AD_RULES: AdRules = { bannerPerHour: 6, nativePerHour: 6, interstitialMinGapMinutes: 5, interstitialPerDay: 6, rewardedPerDay: 3, rewardedXp: 20, minViewSeconds: 15, maxImpressionsPerMinute: 10, minClickDelayMs: 1000 };

const BOT_UA = /bot|crawler|spider|headless|curl|wget|python-requests|httpclient|phantom/i;

async function rulesOf(db: pg.Pool | pg.PoolClient): Promise<AdRules> {
  const r = await db.query<{ value: unknown }>("SELECT value FROM settings WHERE key='ads'");
  const p = adRulesSchema.safeParse(r.rows[0]?.value);
  return p.success ? p.data : DEFAULT_AD_RULES;
}

export type Ineligible = 'off' | 'age' | 'ad-free' | 'provider-ads' | 'licence' | 'cap' | 'sign-in' | 'none';

/**
 * Who may see which ad (MON-002). Ads are never shown to under-16s or family child profiles, never to players
 * with the ad-free benefit, never on top of a publisher's own ads, and never where the game's licence forbids ads.
 * Guests (age unknown) only get 'all' audience creatives.
 */
async function eligibility(db: pg.Pool, req: Request, format: Format, gameSlug: string | undefined, rules: AdRules) {
  const flag = await db.query<{ enabled: boolean }>("SELECT enabled FROM feature_flags WHERE key='ads'");
  if (!flag.rows[0]?.enabled) return { ok: false as const, why: 'off' as Ineligible };
  let audience: 'all' | '16+' = 'all';
  let consented = false;
  let gameId: string | null = null;
  const u = req.user;
  if (u) {
    const row = (await db.query<{ age_band: string | null; managed_by: string | null; ads: boolean | null }>(
      'SELECT u.age_band, u.managed_by, (SELECT c.ads FROM consent_records c WHERE c.user_id=u.id ORDER BY c.id DESC LIMIT 1) AS ads FROM users u WHERE u.id=$1', [u.id])).rows[0];
    if (row?.managed_by || row?.age_band === '13-15') return { ok: false as const, why: 'age' as Ineligible };
    if (row?.age_band === '16-17' || row?.age_band === '18+') audience = '16+';
    consented = !!row?.ads;
    if (await hasBenefit(db, u.id, 'ad-free')) return { ok: false as const, why: 'ad-free' as Ineligible };
  }
  if (format === 'rewarded' && !u) return { ok: false as const, why: 'sign-in' as Ineligible };
  if (gameSlug) {
    const g = (await db.query<{ id: string; provider_ads: boolean; ads_allowed: boolean | null }>(
      'SELECT g.id, g.provider_ads, l.ads_allowed FROM games g LEFT JOIN licences l ON l.id=g.licence_id WHERE g.slug=$1', [gameSlug])).rows[0];
    if (g?.provider_ads) return { ok: false as const, why: 'provider-ads' as Ineligible };
    if (g && g.ads_allowed === false) return { ok: false as const, why: 'licence' as Ineligible };
    gameId = g?.id ?? null;
  }
  // Frequency caps (server side) need an account link: consented players, or rewarded views (opt-in).
  if (u && (consented || format === 'rewarded')) {
    const count = async (interval: string) => Number((await db.query<{ n: string }>(
      `SELECT count(*) AS n FROM ad_views WHERE user_id=$1 AND placement=$2 AND impression_at > now() - $3::interval AND invalid_reason IS NULL`, [u.id, format, interval])).rows[0]!.n);
    if (format === 'banner' && (await count('1 hour')) >= rules.bannerPerHour) return { ok: false as const, why: 'cap' as Ineligible };
    if (format === 'native' && (await count('1 hour')) >= rules.nativePerHour) return { ok: false as const, why: 'cap' as Ineligible };
    if (format === 'interstitial' && ((await count(`${rules.interstitialMinGapMinutes} minutes`)) > 0 || (await count('1 day')) >= rules.interstitialPerDay)) return { ok: false as const, why: 'cap' as Ineligible };
    if (format === 'rewarded') {
      const done = Number((await db.query<{ n: string }>("SELECT count(*) AS n FROM ad_views WHERE user_id=$1 AND placement='rewarded' AND rewarded_xp > 0 AND completed_at > date_trunc('day', now())", [u.id])).rows[0]!.n);
      if (done >= rules.rewardedPerDay) return { ok: false as const, why: 'cap' as Ineligible };
    }
  }
  return { ok: true as const, audience, consented, gameId };
}

/** Ads framework (MON-001, MON-002, MON-007). House creatives only; off by default behind the 'ads' flag. */
export function adRoutes(db: pg.Pool) {
  const r = Router();
  const admin = (req: Request) => requireRole(req, 'admin');
  const audit = (tx: pg.PoolClient | pg.Pool, actor: string, action: string, target: string, details: object) =>
    tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)', [actor, action, target, details]);

  r.get('/ads/decision', rateLimit('ad-decision', 120, 60_000), async (req, res) => {
    const q = parse(z.object({ placement: z.enum(FORMATS), game: z.string().regex(/^[a-z0-9-]{2,60}$/).optional(), page: z.string().max(100).optional() }), req.query);
    res.setHeader('Cache-Control', 'no-store');
    const rules = await rulesOf(db);
    const e = await eligibility(db, req, q.placement, q.game, rules);
    if (!e.ok) { res.json({ ad: null, reason: e.why }); return; }
    const c = await db.query(`SELECT id, format, title, body, link, duration_s, weight FROM ad_creatives
      WHERE active AND format=$1 AND (audience='all' OR $2='16+') AND (starts_at IS NULL OR starts_at <= now()) AND (ends_at IS NULL OR ends_at > now())`, [q.placement, e.audience]);
    if (!c.rows.length) { res.json({ ad: null, reason: 'none' }); return; }
    let pick = Math.random() * c.rows.reduce((a, x) => a + x.weight, 0);
    const creative = c.rows.find((x) => (pick -= x.weight) < 0) ?? c.rows[0]!;
    const keepUser = req.user && (e.consented || q.placement === 'rewarded') ? req.user.id : null;
    const v = await db.query<{ id: string }>('INSERT INTO ad_views(creative_id, placement, page, game_id, user_id) VALUES ($1,$2,$3,$4,$5) RETURNING id', [creative.id, q.placement, q.page ?? null, e.gameId, keepUser]);
    res.json({
      ad: { viewId: v.rows[0]!.id, format: creative.format, title: creative.title, body: creative.body, link: creative.link, label: 'Ad',
        durationS: q.placement === 'rewarded' ? Math.max(creative.duration_s, rules.minViewSeconds) : creative.duration_s,
        reward: q.placement === 'rewarded' ? { xp: rules.rewardedXp, note: 'For watching to the end. Clicking earns nothing.' } : null },
    });
  });

  /**
   * Impression, click and completion events. Invalid traffic (MON-007) is recorded with a reason and left out of
   * every count: automated clients, too many impressions a minute, clicks without or too soon after an impression,
   * and repeats. Rewards are only ever for a completed rewarded view, never for a click (MON-002).
   */
  r.post('/ads/events', rateLimit('ad-events', 120, 60_000), async (req, res) => {
    const b = parse(z.object({ viewId: z.string().uuid(), type: z.enum(['impression', 'click', 'complete']) }), req.body);
    const rules = await rulesOf(db);
    const out = await withTx(db, async (tx) => {
      const v = (await tx.query('SELECT * FROM ad_views WHERE id=$1 FOR UPDATE', [b.viewId])).rows[0];
      if (!v || v.issued_at < new Date(Date.now() - 30 * 60_000)) throw notFound('Ad view');
      if (v.user_id && v.user_id !== req.user?.id) throw notFound('Ad view');
      const mark = async (why: string) => { if (!v.invalid_reason) await tx.query('UPDATE ad_views SET invalid_reason=$2 WHERE id=$1', [v.id, why]); return { counted: false, reason: why }; };
      if (BOT_UA.test(String(req.headers['user-agent'] ?? ''))) return mark('automated client');
      if (b.type === 'impression') {
        if (v.impression_at) return { counted: false, reason: 'repeat' };
        if (v.user_id) {
          const burst = Number((await tx.query<{ n: string }>("SELECT count(*) AS n FROM ad_views WHERE user_id=$1 AND impression_at > now() - interval '1 minute'", [v.user_id])).rows[0]!.n);
          if (burst >= rules.maxImpressionsPerMinute) { await tx.query('UPDATE ad_views SET impression_at=now() WHERE id=$1', [v.id]); return mark('impression burst'); }
        }
        await tx.query('UPDATE ad_views SET impression_at=now() WHERE id=$1', [v.id]);
        return { counted: !v.invalid_reason };
      }
      if (b.type === 'click') {
        if (v.click_at) return { counted: false, reason: 'repeat' };
        await tx.query('UPDATE ad_views SET click_at=now() WHERE id=$1', [v.id]);
        if (!v.impression_at) return mark('click without impression');
        if (Date.now() - new Date(v.impression_at).getTime() < rules.minClickDelayMs) return mark('click too fast');
        return { counted: !v.invalid_reason };
      }
      // complete: rewarded views only, watched for long enough.
      if (v.placement !== 'rewarded') throw conflict('Only rewarded ads can be completed');
      if (v.completed_at) return { counted: false, reason: 'repeat', xp: 0 };
      if (!v.impression_at) return mark('complete without impression');
      const watched = (Date.now() - new Date(v.impression_at).getTime()) / 1000;
      if (watched < rules.minViewSeconds) throw conflict(`Watch to the end (${rules.minViewSeconds} seconds) to get the reward`);
      await tx.query('UPDATE ad_views SET completed_at=now() WHERE id=$1', [v.id]);
      if (v.invalid_reason || !v.user_id) return { counted: false, xp: 0 };
      const done = Number((await tx.query<{ n: string }>("SELECT count(*) AS n FROM ad_views WHERE user_id=$1 AND placement='rewarded' AND rewarded_xp > 0 AND completed_at > date_trunc('day', now())", [v.user_id])).rows[0]!.n);
      if (done >= rules.rewardedPerDay) return { counted: true, xp: 0, reason: 'daily reward limit reached' };
      const xp = await awardXp(tx, v.user_id, rules.rewardedXp, 'rewarded-ad', `ad:${v.id}`);
      await tx.query('UPDATE ad_views SET rewarded_xp=$2 WHERE id=$1', [v.id, xp]);
      return { counted: true, xp };
    });
    res.json(out);
  });

  // ---------- Admin (ADM-011: ads) ----------
  const creativeBody = z.object({
    name: z.string().trim().min(2).max(80), format: z.enum(FORMATS), title: z.string().trim().min(2).max(80), body: z.string().trim().max(200).default(''),
    link: z.string().regex(/^\/(?!\/)[A-Za-z0-9/_?=&.-]*$/, 'House ads link to our own pages, like /daily'), audience: z.enum(['all', '16+']).default('all'),
    durationS: z.number().int().min(0).max(60).default(0), weight: z.number().int().min(1).max(100).default(1), active: z.boolean().default(true),
    startsAt: z.string().datetime().nullable().optional(), endsAt: z.string().datetime().nullable().optional(),
  });

  r.get('/admin/ads', async (req, res) => {
    admin(req);
    const flag = (await db.query<{ enabled: boolean }>("SELECT enabled FROM feature_flags WHERE key='ads'")).rows[0]?.enabled ?? false;
    const creatives = await db.query(`SELECT c.id, c.name, c.format, c.title, c.body, c.link, c.audience, c.duration_s, c.weight, c.active, c.starts_at, c.ends_at,
        count(v.id) FILTER (WHERE v.impression_at IS NOT NULL AND v.invalid_reason IS NULL)::int AS impressions,
        count(v.id) FILTER (WHERE v.click_at IS NOT NULL AND v.invalid_reason IS NULL)::int AS clicks
      FROM ad_creatives c LEFT JOIN ad_views v ON v.creative_id=c.id AND v.issued_at > now() - interval '30 days' GROUP BY c.id ORDER BY c.format, c.name`);
    res.json({ enabled: flag, rules: await rulesOf(db), creatives: creatives.rows });
  });

  r.post('/admin/ads/creatives', async (req, res) => {
    const u = admin(req);
    const b = parse(creativeBody.extend({ reason: z.string().trim().min(2).max(300) }), req.body);
    const id = await withTx(db, async (tx) => {
      const ins = await tx.query(`INSERT INTO ad_creatives(name,format,title,body,link,audience,duration_s,weight,active,starts_at,ends_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [b.name, b.format, b.title, b.body, b.link, b.audience, b.durationS, b.weight, b.active, b.startsAt ?? null, b.endsAt ?? null]);
      await audit(tx, u.id, 'ads.creative.create', `creative:${ins.rows[0].id}`, { reason: b.reason, name: b.name, format: b.format });
      return ins.rows[0].id as string;
    });
    res.status(201).json({ id });
  });

  r.patch('/admin/ads/creatives/:id', async (req, res) => {
    const u = admin(req);
    const id = parse(z.string().uuid(), req.params.id);
    const b = parse(z.object({ active: z.boolean().optional(), weight: z.number().int().min(1).max(100).optional(), reason: z.string().trim().min(2).max(300) }), req.body);
    await withTx(db, async (tx) => {
      const up = await tx.query('UPDATE ad_creatives SET active=COALESCE($2,active), weight=COALESCE($3,weight) WHERE id=$1', [id, b.active ?? null, b.weight ?? null]);
      if (!up.rowCount) throw notFound('Creative');
      await audit(tx, u.id, 'ads.creative.update', `creative:${id}`, { reason: b.reason, active: b.active, weight: b.weight });
    });
    res.status(204).end();
  });

  r.put('/admin/ads/rules', async (req, res) => {
    const u = admin(req);
    const b = parse(adRulesSchema.extend({ reason: z.string().trim().min(2).max(300) }), req.body);
    const { reason, ...rules } = b;
    await withTx(db, async (tx) => {
      const before = await rulesOf(tx);
      await tx.query("INSERT INTO settings(key,value) VALUES ('ads',$1) ON CONFLICT (key) DO UPDATE SET value=$1", [rules]);
      await audit(tx, u.id, 'ads.rules', 'settings:ads', { reason, before, after: rules });
    });
    res.json(rules);
  });

  r.put('/admin/ads/network-reports/:day', async (req, res) => {
    const u = admin(req);
    const day = parse(z.string().date(), req.params.day);
    const b = parse(z.object({ network: z.enum(['house']), impressions: z.number().int().min(0), clicks: z.number().int().min(0), revenueMicros: z.number().int().min(0).default(0), currency: z.string().regex(/^[A-Z]{3}$/).default('USD'), reason: z.string().trim().min(2).max(300) }), req.body);
    await withTx(db, async (tx) => {
      await tx.query(`INSERT INTO ad_network_reports(day,network,impressions,clicks,revenue_micros,currency,entered_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (day, network) DO UPDATE SET impressions=$3, clicks=$4, revenue_micros=$5, currency=$6, entered_by=$7, created_at=now()`, [day, b.network, b.impressions, b.clicks, b.revenueMicros, b.currency, u.id]);
      await audit(tx, u.id, 'ads.network-report', `ads:${b.network}:${day}`, { reason: b.reason, impressions: b.impressions, clicks: b.clicks });
    });
    res.status(204).end();
  });

  /** Reconciliation and invalid traffic (MON-007): our counted numbers vs what the network reported, per day. */
  r.get('/admin/ads/reconciliation', async (req, res) => {
    admin(req);
    const q = parse(z.object({ from: z.string().date(), to: z.string().date() }), req.query);
    const ours = await db.query(`SELECT (issued_at AT TIME ZONE 'utc')::date::text AS day,
        count(*) FILTER (WHERE impression_at IS NOT NULL AND invalid_reason IS NULL)::int AS impressions,
        count(*) FILTER (WHERE click_at IS NOT NULL AND invalid_reason IS NULL)::int AS clicks,
        count(*) FILTER (WHERE invalid_reason IS NOT NULL)::int AS invalid,
        count(*) FILTER (WHERE rewarded_xp > 0)::int AS rewarded
      FROM ad_views WHERE (issued_at AT TIME ZONE 'utc')::date BETWEEN $1 AND $2 GROUP BY 1`, [q.from, q.to]);
    const theirs = await db.query("SELECT day::text AS day, network, impressions, clicks, revenue_micros, currency FROM ad_network_reports WHERE day BETWEEN $1 AND $2", [q.from, q.to]);
    const reasons = await db.query(`SELECT invalid_reason AS reason, count(*)::int AS n FROM ad_views WHERE invalid_reason IS NOT NULL AND (issued_at AT TIME ZONE 'utc')::date BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 2 DESC`, [q.from, q.to]);
    const days = new Set([...ours.rows.map((r) => r.day), ...theirs.rows.map((r) => r.day)]);
    const pct = (a: number, b: number) => (b === 0 ? (a === 0 ? 0 : null) : Math.round(((a - b) / b) * 1000) / 10);
    res.json({
      days: [...days].sort().map((d) => {
        const o = ours.rows.find((r) => r.day === d) ?? { impressions: 0, clicks: 0, invalid: 0, rewarded: 0 };
        const t = theirs.rows.find((r) => r.day === d) ?? null;
        return { day: d, ours: { impressions: o.impressions, clicks: o.clicks, invalid: o.invalid, rewarded: o.rewarded }, network: t,
          impressionGapPercent: t ? pct(t.impressions, o.impressions) : null, clickGapPercent: t ? pct(t.clicks, o.clicks) : null };
      }),
      invalidReasons: reasons.rows,
    });
  });

  /** Players can see why they get (or don't get) ads: an honest, simple explanation. */
  r.get('/me/ads', async (req, res) => {
    requireUser(req);
    const rules = await rulesOf(db);
    const e = await eligibility(db, req, 'banner', undefined, rules);
    res.json({ shown: e.ok, reason: e.ok ? null : e.why, rewardedLeftToday: e.ok ? rules.rewardedPerDay : 0 });
  });

  return r;
}

/** Ad views older than 30 days lose their account link; the counts stay (MON-002). */
export async function purgeAdViews(db: pg.Pool) {
  return (await db.query("UPDATE ad_views SET user_id=NULL WHERE user_id IS NOT NULL AND issued_at < now() - interval '30 days'")).rowCount ?? 0;
}
