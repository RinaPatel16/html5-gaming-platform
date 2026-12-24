import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type pg from 'pg';
import { config } from '../config';

type Db = pg.Pool | pg.PoolClient;

/** Publisher portal rules (MKT-006, MKT-009). */
export const PUBLISHER_TERMS_VERSION = 'draft-2026-12';
export const PARTNER_SCOPES = ['catalogue:read', 'analytics:read'] as const;
export const WEBHOOK_EVENTS = ['game.added', 'game.updated', 'game.removed'] as const;
export const PARTNER_LIMITS = {
  keys: 10, domains: 20, games: 200, sandboxGames: 3, webhooks: 5,
  livePerMin: 120, sandboxPerMin: 30, webhookAttempts: 5, webhookTimeoutMs: 5000, webhookDisableAfter: 20,
} as const;

/**
 * Games a partner may offer: published, not Premium-only, with a current licence that allows redistribution, and
 * either ours or a developer game whose developer opted in. `g` is games, `l` is licences.
 */
export const DISTRIBUTABLE = `g.status='published' AND g.slug<>'mini-maker' AND NOT g.subscriber_only
  AND l.redistribution AND (l.expires_at IS NULL OR l.expires_at >= CURRENT_DATE) AND (l.starts_at IS NULL OR l.starts_at <= CURRENT_DATE)
  AND (g.source='original' OR EXISTS (SELECT 1 FROM dev_games dg WHERE dg.game_id=g.id AND dg.allow_distribution))`;

/** Secret keys look like jl_live_<prefix>_<secret>; only a hash is stored. */
export function newKey(env: 'live' | 'sandbox') {
  const prefix = randomBytes(6).toString('hex');
  const secret = randomBytes(24).toString('base64url');
  return { prefix, key: `jl_${env}_${prefix}_${secret}`, hash: hashKey(secret) };
}
export const hashKey = (secret: string) => createHash('sha256').update(`partner-key:${secret}`).digest('hex');
export function splitKey(raw: string | undefined) {
  const m = /^jl_(live|sandbox)_([0-9a-f]{12})_([A-Za-z0-9_-]{32})$/.exec(raw ?? '');
  return m ? { env: m[1] as 'live' | 'sandbox', prefix: m[2]!, secret: m[3]! } : null;
}
export function sameHash(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** An embedding site: an exact https origin, or http://localhost / 127.0.0.1 (with any port) for testing. */
export function normaliseOrigin(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.username || u.password || (u.pathname !== '/' && u.pathname !== '') || u.search || u.hash) return null;
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol === 'https:' && !local && u.hostname.includes('.') && !isIP(u.hostname)) return u.origin;
  if (u.protocol === 'http:' && local) return u.origin;
  return null;
}
export const isLocalOrigin = (o: string) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);

/** Fields partners receive for a game (MKT-008). Nothing about players. */
export const PARTNER_GAME_COLUMNS = `g.slug, g.title, g.short_description, g.developer, g.updated_at, g.release_date, g.orientation, g.devices, g.inputs,
  g.session_minutes, g.difficulty, g.age_rating, g.accessibility, g.capabilities, g.languages, g.size_kb, g.verification, g.thumbnail_path,
  l.territories, ARRAY(SELECT gc.category_slug FROM game_categories gc WHERE gc.game_id=g.id ORDER BY gc.category_slug) AS categories`;
export function partnerGame(r: Record<string, any>, publisherSlug: string, webOrigin = config.webOrigin) {
  return {
    slug: r.slug, title: r.title, shortDescription: r.short_description, developer: r.developer, categories: r.categories,
    releaseDate: r.release_date, updatedAt: r.updated_at, orientation: r.orientation, devices: r.devices, inputs: r.inputs,
    sessionMinutes: r.session_minutes, difficulty: r.difficulty, ageRating: r.age_rating, accessibility: r.accessibility,
    capabilities: r.capabilities, languages: r.languages, sizeKb: r.size_kb, scoreVerification: r.verification, territories: r.territories,
    thumbnailUrl: `${config.gamesOrigin}${r.thumbnail_path}`,
    embedUrl: `${webOrigin}/embed/${publisherSlug}/${r.slug}`,
    launchUrl: `${webOrigin}/launch/${publisherSlug}/${r.slug}`,
  };
}

/** Queues an event for every active webhook that wants it. game.added goes to everyone; the others to publishers offering the game. */
export async function emitPartnerEvent(db: Db, event: (typeof WEBHOOK_EVENTS)[number], gameId: string) {
  const g = (await db.query<{ slug: string; title: string }>('SELECT slug, title FROM games WHERE id=$1', [gameId])).rows[0];
  if (!g) return;
  const hooks = event === 'game.added'
    ? await db.query<{ id: string }>("SELECT w.id FROM publisher_webhooks w JOIN publishers p ON p.id=w.publisher_id WHERE w.active AND p.status<>'suspended' AND $1 = ANY(w.events)", [event])
    : await db.query<{ id: string }>(`SELECT w.id FROM publisher_webhooks w JOIN publishers p ON p.id=w.publisher_id JOIN publisher_games pg ON pg.publisher_id=p.id
        WHERE w.active AND p.status<>'suspended' AND $1 = ANY(w.events) AND pg.game_id=$2`, [event, gameId]);
  for (const h of hooks.rows) {
    await db.query('INSERT INTO webhook_deliveries(webhook_id,event,payload) VALUES ($1,$2,$3)', [h.id, event, { event, game: { slug: g.slug, title: g.title }, at: new Date().toISOString() }]);
  }
}

/** Webhook addresses must be https on a public address. Loopback is allowed outside production so tests can listen. */
export async function webhookTarget(raw: string): Promise<{ ok: true; url: URL } | { ok: false; reason: string }> {
  let u: URL;
  try { u = new URL(raw); } catch { return { ok: false, reason: 'not a valid address' }; }
  if (u.username || u.password) return { ok: false, reason: 'no user names or passwords in the address' };
  const loopback = u.hostname === '127.0.0.1' || u.hostname === 'localhost';
  if (loopback && !config.isProd && (u.protocol === 'http:' || u.protocol === 'https:')) return { ok: true, url: u };
  if (u.protocol !== 'https:') return { ok: false, reason: 'use https' };
  if (u.port && u.port !== '443') return { ok: false, reason: 'use the standard https port' };
  let addrs: { address: string }[];
  try { addrs = await lookup(u.hostname, { all: true }); } catch { return { ok: false, reason: 'the host name does not resolve' }; }
  if (!addrs.length || addrs.some((a) => privateAddress(a.address))) return { ok: false, reason: 'the address points to a private network' };
  return { ok: true, url: u };
}
export function privateAddress(ip: string) {
  if (ip.startsWith('::ffff:')) return privateAddress(ip.slice(7));
  if (ip.includes(':')) return ip === '::1' || ip === '::' || /^f[cd]/i.test(ip) || /^fe[89ab]/i.test(ip);
  const [a, b] = ip.split('.').map(Number) as [number, number];
  return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

export const signWebhook = (secret: string, timestamp: string, body: string) => createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');

/** Sends due deliveries: signed (Joyloop-Signature: t=..., v1=...), retried with backoff, given up after a few tries. */
export async function dispatchWebhooks(db: pg.Pool, limit = 50) {
  const due = await db.query<{ id: string; event: string; payload: unknown; attempts: number; webhook_id: string; url: string; secret: string }>(
    `UPDATE webhook_deliveries d SET attempts=attempts+1, next_at=now() + interval '10 minutes'
      FROM publisher_webhooks w WHERE w.id=d.webhook_id AND d.id IN (SELECT id FROM webhook_deliveries WHERE status='pending' AND next_at<=now() ORDER BY next_at LIMIT $1 FOR UPDATE SKIP LOCKED)
      RETURNING d.id, d.event, d.payload, d.attempts, d.webhook_id, w.url, w.secret`, [limit]);
  let sent = 0;
  for (const d of due.rows) {
    const body = JSON.stringify({ id: d.id, ...(d.payload as object) });
    const ts = String(Math.floor(Date.now() / 1000));
    let status: number | null = null; let error: string | null = null;
    const target = await webhookTarget(d.url);
    if (!target.ok) error = target.reason;
    else {
      try {
        const r = await fetch(target.url, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(PARTNER_LIMITS.webhookTimeoutMs),
          headers: { 'content-type': 'application/json', 'user-agent': 'Joyloop-Webhooks/1', 'joyloop-event': d.event, 'joyloop-signature': `t=${ts}, v1=${signWebhook(d.secret, ts, body)}` }, body });
        status = r.status;
        if (r.status < 200 || r.status >= 300) error = `answered ${r.status}`;
      } catch (e) { error = (e as Error).name === 'TimeoutError' ? 'timed out' : 'could not connect'; }
    }
    if (!error) {
      sent++;
      await db.query("UPDATE webhook_deliveries SET status='delivered', delivered_at=now(), last_status=$2, last_error=NULL WHERE id=$1", [d.id, status]);
      await db.query('UPDATE publisher_webhooks SET failures=0 WHERE id=$1', [d.webhook_id]);
    } else {
      const giveUp = d.attempts >= PARTNER_LIMITS.webhookAttempts;
      await db.query(`UPDATE webhook_deliveries SET status=$2, last_status=$3, last_error=$4, next_at=now() + ($5 || ' seconds')::interval WHERE id=$1`,
        [d.id, giveUp ? 'failed' : 'pending', status, error, String(30 * 2 ** (d.attempts - 1))]);
      await db.query('UPDATE publisher_webhooks SET failures=failures+1, active = failures+1 < $2 WHERE id=$1', [d.webhook_id, PARTNER_LIMITS.webhookDisableAfter]);
    }
  }
  return sent;
}

/** Daily partner counters (no player identifiers). */
export async function countPartner(db: Db, publisherId: string, gameId: string, kind: 'embed_load' | 'play_start' | 'launch') {
  await db.query(`INSERT INTO partner_stats(publisher_id,game_id,kind,n) VALUES ($1,$2,$3,1)
    ON CONFLICT (publisher_id,game_id,day,kind) DO UPDATE SET n=partner_stats.n+1`, [publisherId, gameId, kind]);
}
