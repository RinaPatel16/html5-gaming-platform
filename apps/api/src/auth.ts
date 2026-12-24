import type { NextFunction, Request, Response } from 'express';
import type pg from 'pg';
import { config } from './config';
import { signToken, verifyToken } from './security';
import { ApiError, forbidden, unauthorized } from './http';

export const SESSION_COOKIE = 'h5_session';

export interface AuthUser { id: string; kind: 'guest' | 'player'; role: 'player' | 'editor' | 'admin'; sessionId: string; username: string | null; displayName: string | null; mfa?: boolean; managedBy?: string | null }

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request { user?: AuthUser }
  }
}

export function readToken(req: Request): string | undefined {
  const header = req.header('authorization');
  if (header?.startsWith('Bearer ')) return header.slice(7);
  return (req.cookies as Record<string, string> | undefined)?.[SESSION_COOKIE];
}

export async function createSession(db: pg.Pool | pg.PoolClient, userId: string, kind: 'guest' | 'player', userAgent?: string) {
  const days = kind === 'guest' ? config.guestSessionDays : config.sessionDays;
  const expires = new Date(Date.now() + days * 86400_000);
  const r = await db.query<{ id: string }>('INSERT INTO user_sessions(user_id,expires_at,user_agent) VALUES ($1,$2,$3) RETURNING id', [userId, expires, userAgent?.slice(0, 200) ?? null]);
  const sid = r.rows[0]!.id;
  return { token: signToken({ sid, uid: userId, exp: expires.getTime() }), expires, sid };
}

export function setSessionCookie(res: Response, token: string, expires: Date) {
  res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: config.isProd, expires, path: '/' });
}

/** Resolves the current user if a valid, unrevoked session token is present. Never throws. */
export function loadUser(db: pg.Pool) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const p = verifyToken(readToken(req));
      if (p) {
        const r = await db.query(
          `SELECT u.id, u.kind, u.role, u.username, u.display_name, u.mfa_enabled_at IS NOT NULL AS mfa, u.managed_by FROM user_sessions s JOIN users u ON u.id = s.user_id
           WHERE s.id = $1 AND s.user_id = $2 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.deleted_at IS NULL
             AND NOT (u.suspended_at IS NOT NULL AND (u.suspended_until IS NULL OR u.suspended_until > now()))`, [p.sid, p.uid]);
        const u = r.rows[0];
        if (u) req.user = { id: u.id, kind: u.kind, role: u.role, sessionId: p.sid, username: u.username, displayName: u.display_name, mfa: u.mfa, managedBy: u.managed_by };
      }
      next();
    } catch (e) {
      next(e);
    }
  };
}

export function requireUser(req: Request): AuthUser {
  if (!req.user) throw unauthorized('A guest or player session is required');
  return req.user;
}

export function requirePlayer(req: Request): AuthUser {
  const u = requireUser(req);
  if (u.kind !== 'player') throw unauthorized('Create an account or sign in to do this');
  return u;
}

export function requireRole(req: Request, ...roles: AuthUser['role'][]): AuthUser {
  const u = requirePlayer(req);
  if (!roles.includes(u.role)) throw forbidden();
  // FND-016: with a separate admin site, a browser on the player site can't use staff tools, even with a staff session.
  const origin = req.header('origin');
  if (config.adminOrigin && origin && origin !== config.adminOrigin) throw new ApiError(403, 'admin_site_only', 'Staff tools are only available on the admin site.');
  if (config.requireStaffMfa && !u.mfa) throw new ApiError(403, 'mfa_required', 'Turn on two-step sign-in in your profile before using staff tools.');
  return u;
}

/** CSRF defence for cookie-authenticated, state-changing requests: require a custom header,
 * which a cross-site page cannot send without a CORS preflight that only our web origin passes. */
export function csrfGuard(req: Request, _res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.header('authorization')?.startsWith('Bearer ')) return next();
  if (req.header('x-h5-client') !== 'web') return next(forbidden('Missing client header'));
  next();
}
