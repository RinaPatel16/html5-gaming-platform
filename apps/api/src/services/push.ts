import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type pg from 'pg';
import * as webpush from 'web-push';
import { config } from '../config';
import { DEFAULT_NOTIFICATION_PREFS, inQuietHours, notificationPrefsSchema, type NotificationPrefs } from './engagement';

/**
 * Web push (OPS-010). Players opt in per browser. A dispatcher pushes each new notification once, only when push is on
 * for the player, the notice's kind is on, and it is not their quiet hours. Pushes carry only the title, a short body
 * and a link on this site. VAPID keys come from the environment; development makes and keeps a local pair.
 */
const KEY_FILE = process.env.VAPID_KEY_FILE ?? new URL('../../data/vapid.json', import.meta.url).pathname;
let keys: { publicKey: string; privateKey: string } | null = null;
export function vapidKeys() {
  if (keys) return keys;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) keys = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  else if (config.isProd) return null; // production needs real keys from the environment
  else if (existsSync(KEY_FILE)) keys = JSON.parse(readFileSync(KEY_FILE, 'utf8'));
  else { keys = webpush.generateVAPIDKeys(); mkdirSync(dirname(KEY_FILE), { recursive: true }); writeFileSync(KEY_FILE, JSON.stringify(keys)); }
  return keys;
}

/** Only real browser push services (and loopback outside production, for tests) can be push endpoints. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /^web\.push\.apple\.com$/, /\.push\.apple\.com$/];
export function allowedEndpoint(raw: string) {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (!config.isProd && u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) return true;
  return u.protocol === 'https:' && !u.username && !u.password && PUSH_HOSTS.some((h) => h.test(u.hostname));
}

/** Which preference switches a kind of notice; kinds without their own switch follow the main push switch. */
const KIND_PREF: Record<string, keyof NotificationPrefs> = { challenge: 'challengeBeaten', quest: 'quests', achievement: 'achievements', referral: 'referrals' };
export const PUSH_LIMITS = { perUser: 5, batch: 100, maxAgeMinutes: 60, maxFailures: 3 } as const;

type Sub = { endpoint: string; keys: { p256dh: string; auth: string } };
/** Builds the encrypted, VAPID-signed request with web-push and sends it with fetch (so loopback test services work too). */
async function sendPush(sub: Sub, payload: string, options: webpush.RequestOptions) {
  const d = webpush.generateRequestDetails(sub, payload, options);
  const res = await fetch(d.endpoint, { method: d.method, headers: d.headers as Record<string, string>, body: d.body ? new Uint8Array(d.body as Buffer) : null, signal: AbortSignal.timeout(5000), redirect: 'error' });
  if (!res.ok) throw Object.assign(new Error(`push service answered ${res.status}`), { statusCode: res.status });
}

export async function dispatchPush(db: pg.Pool, now = new Date(), send: typeof sendPush = sendPush) {
  const k = vapidKeys();
  if (!k || (config.isProd && !process.env.VAPID_SUBJECT)) return { sent: 0 };
  const due = (await db.query(`UPDATE notifications SET push_state='sending' WHERE id IN (
      SELECT id FROM notifications WHERE push_state IS NULL AND created_at > $1::timestamptz - make_interval(mins => $2) ORDER BY created_at LIMIT $3 FOR UPDATE SKIP LOCKED)
    RETURNING id, user_id, kind, title, body, link, dedupe_key`, [now, PUSH_LIMITS.maxAgeMinutes, PUSH_LIMITS.batch])).rows;
  let sent = 0;
  for (const n of due) {
    const pr = (await db.query('SELECT p.prefs, u.managed_by, u.age_band FROM users u LEFT JOIN notification_prefs p ON p.user_id=u.id WHERE u.id=$1', [n.user_id])).rows[0];
    const parsed = notificationPrefsSchema.partial().safeParse(pr?.prefs ?? {});
    const prefs = { ...DEFAULT_NOTIFICATION_PREFS, ...(parsed.success ? parsed.data : {}) };
    const subs = (await db.query('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id=$1', [n.user_id])).rows;
    const state = !subs.length ? 'no-subscription' : !prefs.push || pr?.managed_by ? 'off' : KIND_PREF[n.kind] && !prefs[KIND_PREF[n.kind]!] ? 'kind-off' : inQuietHours(prefs, now) && !String(n.dedupe_key ?? '').startsWith('push-test:') ? 'quiet-hours' : 'sent'; // a test the player just asked for is sent even in quiet hours
    if (state === 'sent') {
      const payload = JSON.stringify({ title: String(n.title).slice(0, 120), body: String(n.body ?? '').slice(0, 200), link: n.link && String(n.link).startsWith('/') ? n.link : '/notifications', tag: n.id });
      for (const s of subs) {
        try {
          await send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { vapidDetails: { subject: process.env.VAPID_SUBJECT ?? 'mailto:push@example.invalid', publicKey: k.publicKey, privateKey: k.privateKey }, TTL: 3600 });
          await db.query('UPDATE push_subscriptions SET failures=0, last_ok_at=now() WHERE id=$1', [s.id]);
          sent++;
        } catch (e) {
          const code = (e as { statusCode?: number }).statusCode;
          // 404/410: the browser dropped the subscription. Other failures are retried a few times, then dropped.
          if (code === 404 || code === 410) await db.query('DELETE FROM push_subscriptions WHERE id=$1', [s.id]);
          else {
            const f = (await db.query<{ failures: number }>('UPDATE push_subscriptions SET failures=failures+1 WHERE id=$1 RETURNING failures', [s.id])).rows[0]?.failures ?? 0;
            if (f >= PUSH_LIMITS.maxFailures) await db.query('DELETE FROM push_subscriptions WHERE id=$1', [s.id]);
          }
        }
      }
    }
    await db.query('UPDATE notifications SET push_state=$2 WHERE id=$1', [n.id, state]);
  }
  return { sent };
}
