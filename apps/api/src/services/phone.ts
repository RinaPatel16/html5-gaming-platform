import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type pg from 'pg';
import { config } from '../config';
import { ApiError } from '../http';

type Db = pg.Pool | pg.PoolClient;

/**
 * SMS and one-time codes (USR-011, I18N-003). Only a test provider exists: messages go to an outbox staff can read
 * outside production. A real SMS provider is added once the owner chooses one and accepts its agreement.
 */
export interface SmsProvider { id: string; testMode: boolean; send(db: Db, phone: string, body: string): Promise<void> }
export const testSms: SmsProvider = {
  id: 'test-sms', testMode: true,
  async send(db, phone, body) { await db.query('INSERT INTO sms_outbox(phone,body,provider) VALUES ($1,$2,$3)', [phone, body, 'test-sms']); },
};
export function smsProvider(): SmsProvider | null { return config.isProd ? null : testSms; }

export const PHONE_LIMITS = { codeMinutes: 5, attempts: 5, perPhonePer10Min: 3 } as const;
/** E.164: + and 8 to 15 digits. */
export function normalisePhone(raw: string): string | null {
  const p = raw.replace(/[\s().-]/g, '');
  return /^\+[1-9]\d{7,14}$/.test(p) ? p : null;
}
export const maskPhone = (p: string) => `${p.slice(0, 3)}${'•'.repeat(Math.max(0, p.length - 5))}${p.slice(-2)}`;
const hashCode = (phone: string, code: string) => createHmac('sha256', config.tokenSecret).update(`phone:${phone}:${code}`).digest('hex');

/** Sends a 6-digit code. Refuses when the phone asked for too many codes lately. */
export async function sendCode(db: Db, phone: string, purpose: 'link' | 'login' | 'carrier', userId: string | null, ref: string | null, text: (code: string) => string) {
  const sms = smsProvider();
  if (!sms) throw new ApiError(503, 'sms_unavailable', 'Text messages are not set up yet');
  const recent = (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM phone_codes WHERE phone=$1 AND created_at > now() - interval '10 minutes'", [phone])).rows[0]!.n;
  if (recent >= PHONE_LIMITS.perPhonePer10Min) throw new ApiError(429, 'rate_limited', 'Too many codes for this number. Wait 10 minutes and try again.');
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await db.query(`INSERT INTO phone_codes(phone,purpose,user_id,ref,code_hash,expires_at) VALUES ($1,$2,$3,$4,$5, now() + ($6 || ' minutes')::interval)`,
    [phone, purpose, userId, ref, hashCode(phone, code), String(PHONE_LIMITS.codeMinutes)]);
  await sms.send(db, phone, text(code));
}

/** Checks the newest unused code for this phone and purpose; five wrong tries end it. */
export async function checkCode(db: Db, phone: string, purpose: 'link' | 'login' | 'carrier', code: string, ref: string | null = null, userId: string | null = null): Promise<{ userId: string | null } | null> {
  const row = (await db.query<{ id: string; code_hash: string; attempts: number; user_id: string | null }>(
    `SELECT id, code_hash, attempts, user_id FROM phone_codes WHERE phone=$1 AND purpose=$2 AND ($3::text IS NULL OR ref=$3) AND ($4::uuid IS NULL OR user_id=$4) AND used_at IS NULL AND expires_at > now()
      ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [phone, purpose, ref, userId])).rows[0];
  if (!row || row.attempts >= PHONE_LIMITS.attempts) return null;
  const want = Buffer.from(row.code_hash), got = Buffer.from(hashCode(phone, /^\d{6}$/.test(code) ? code : 'x'));
  if (want.length !== got.length || !timingSafeEqual(want, got)) {
    await db.query('UPDATE phone_codes SET attempts=attempts+1 WHERE id=$1', [row.id]);
    return null;
  }
  await db.query('UPDATE phone_codes SET used_at=now() WHERE id=$1', [row.id]);
  return { userId: row.user_id };
}

/**
 * Carrier billing adapter (I18N-003): charges a phone's mobile balance after the payer confirms with a code. Only a
 * test adapter exists; it confirms the test checkout and never moves money. A real carrier needs an agreement.
 */
export interface CarrierBilling { id: string; testMode: boolean }
export const testCarrier: CarrierBilling = { id: 'test-carrier', testMode: true };
export function carrierBilling(): CarrierBilling | null { return config.isProd ? null : testCarrier; }

/** Partner sign-in assertions (I18N-003): compact HS256 tokens signed with the tenant's secret. */
export function verifyPartnerToken(token: string, secret: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [h, p, sig] = parts as [string, string, string];
  let header: { alg?: string; typ?: string };
  try { header = JSON.parse(Buffer.from(h, 'base64url').toString()); } catch { return null; }
  if (header.alg !== 'HS256') return null;
  const want = createHmac('sha256', secret).update(`${h}.${p}`).digest();
  const got = Buffer.from(sig, 'base64url');
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try { return JSON.parse(Buffer.from(p, 'base64url').toString()); } catch { return null; }
}
export function signPartnerToken(claims: Record<string, unknown>, secret: string) {
  const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const p = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${h}.${p}.${createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url')}`;
}
