import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { config } from '../config';

/** Claims in a game identity token (DEV-007). sub is a per-game pseudonym: the same player has a different id in every game. */
export interface IdentityClaims { iss: 'joyloop'; aud: string; sub: string; name: string | null; guest: boolean; preview: boolean; iat: number; exp: number; jti: string }

const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64url');
const sign = (body: string) => createHmac('sha256', config.tokenSecret).update(`identity.v1.${body}`).digest('base64url');

/** Stable pseudonymous player id for one game. It cannot be linked to the player's id in another game. */
export function playerIdFor(gameId: string, userId: string) {
  return `p_${createHmac('sha256', config.tokenSecret).update(`pid:${gameId}:${userId}`).digest('base64url').slice(0, 22)}`;
}

export function issueIdentity(c: Omit<IdentityClaims, 'iss' | 'iat' | 'exp' | 'jti'>, ttlSeconds = 3600): { token: string; claims: IdentityClaims } {
  const now = Math.floor(Date.now() / 1000);
  const claims: IdentityClaims = { iss: 'joyloop', ...c, iat: now, exp: now + ttlSeconds, jti: randomBytes(9).toString('base64url') };
  const body = b64(JSON.stringify(claims));
  return { token: `jid1.${body}.${sign(body)}`, claims };
}

/** Returns the claims if the token is genuine, unexpired and for this game; otherwise a reason. */
export function verifyIdentity(token: string, audience: string): { ok: true; claims: IdentityClaims } | { ok: false; reason: string } {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'jid1') return { ok: false, reason: 'malformed' };
  const want = Buffer.from(sign(parts[1]!));
  const got = Buffer.from(parts[2]!);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return { ok: false, reason: 'bad-signature' };
  let claims: IdentityClaims;
  try { claims = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')); } catch { return { ok: false, reason: 'malformed' }; }
  if (claims.aud !== audience) return { ok: false, reason: 'wrong-game' };
  if (claims.exp < Math.floor(Date.now() / 1000)) return { ok: false, reason: 'expired' };
  return { ok: true, claims };
}
