import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { config } from '../config';

/** RFC 4648 base32 (no padding), as used by authenticator apps. */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(s: string): Buffer {
  const clean = s.replace(/=+$/, '').replace(/\s+/g, '').toUpperCase();
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const c of clean) {
    const i = B32.indexOf(c);
    if (i < 0) throw new Error('bad base32');
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

/** RFC 4226 HOTP / RFC 6238 TOTP (SHA-1, 6 digits, 30 s): what common authenticator apps expect. */
export function hotp(secret: Buffer, counter: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', secret).update(msg).digest();
  const o = h[h.length - 1]! & 15;
  const code = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(code % 1_000_000).padStart(6, '0');
}
export const totpStep = (ms = Date.now()) => Math.floor(ms / 30_000);

/** Returns the matching step (to block replays) or null. Accepts one step of clock drift either way. */
export function verifyTotp(secret: Buffer, code: string, lastStep: number | null, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const cur = totpStep(now);
  for (const step of [cur, cur - 1, cur + 1]) {
    if (lastStep !== null && step <= lastStep) continue;
    const a = Buffer.from(hotp(secret, step)), b = Buffer.from(code);
    if (timingSafeEqual(a, b)) return step;
  }
  return null;
}

export function newSecret(): Buffer { return randomBytes(20); }

export function otpauthUri(secretB32: string, account: string): string {
  const issuer = encodeURIComponent(config.brandName);
  return `otpauth://totp/${issuer}:${encodeURIComponent(account)}?secret=${secretB32}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
}

/** Secrets are encrypted at rest with a key derived from the server secret (AES-256-GCM). */
const key = () => createHash('sha256').update(`mfa:${config.tokenSecret}`).digest();
export function sealSecret(secret: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(secret), c.final()]);
  return `v1.${iv.toString('base64url')}.${enc.toString('base64url')}.${c.getAuthTag().toString('base64url')}`;
}
export function openSecret(sealed: string): Buffer {
  const [v, iv, enc, tag] = sealed.split('.');
  if (v !== 'v1' || !iv || !enc || !tag) throw new Error('bad sealed secret');
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(enc, 'base64url')), d.final()]);
}

export function recoveryCodes(n = 8): string[] {
  return Array.from({ length: n }, () => randomBytes(5).toString('hex').replace(/(.{5})/, '$1-'));
}
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
