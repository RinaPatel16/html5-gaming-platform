import type { Request } from 'express';
import type pg from 'pg';

/**
 * White-label tenants (I18N-002). A tenant is a branded site on its own host that shows all games or only its list.
 * Accounts, leaderboards and moderation stay shared with the main site (ADR-017); the catalogue, branding, language
 * and game skin are per tenant. The web app tells the API which tenant a request is for with the x-h5-tenant header.
 */
export interface Tenant { id: string; slug: string; name: string; hosts: string[]; status: 'draft' | 'active' | 'paused'; theme: { brand?: string; accent?: string; tagline?: string }; skin: { primary: string; accent: string; label: string } | null; default_locale: string; game_scope: 'all' | 'list'; ads: boolean; profile: 'standard' | 'school'; agreement_ref: string | null }

let cache: { at: number; list: Tenant[] } = { at: 0, list: [] };
export async function activeTenants(db: pg.Pool | pg.PoolClient, fresh = false): Promise<Tenant[]> {
  if (!fresh && Date.now() - cache.at < 30_000) return cache.list;
  cache = { at: Date.now(), list: (await db.query<Tenant>("SELECT * FROM tenants WHERE status='active'")).rows };
  return cache.list;
}
export const clearTenantCache = () => { cache = { at: 0, list: [] }; };

export async function requestTenant(db: pg.Pool | pg.PoolClient, req: Request): Promise<Tenant | null> {
  const slug = req.header('x-h5-tenant');
  if (!slug || !/^[a-z0-9-]{2,40}$/.test(slug)) return null;
  return (await activeTenants(db)).find((t) => t.slug === slug) ?? null;
}

/** Extra catalogue condition for a tenant that lists its games. `g` is the games alias. School sites show all-ages games only. */
export function tenantSql(t: Tenant | null, alias = 'g') {
  if (!t) return 'TRUE';
  if (!/^[0-9a-f-]{36}$/.test(t.id)) return 'FALSE';
  const school = t.profile === 'school' ? `${alias}.age_rating = 'all' AND NOT ${alias}.subscriber_only` : 'TRUE';
  if (t.game_scope === 'all') return school;
  return `${school} AND EXISTS (SELECT 1 FROM tenant_games tg WHERE tg.tenant_id='${t.id}' AND tg.game_id=${alias}.id)`;
}

/**
 * CMP-003: on a school site these API areas are closed: chat and rooms, friends and groups, forums and community,
 * player-made content and media, reviews and polls, shopping, Premium and payments, and ads.
 */
export const SCHOOL_CLOSED = ['/rooms', '/groups', '/friends', '/follows', '/forums', '/threads', '/community', '/community-review', '/creations', '/media', '/reviews', '/polls', '/ideas', '/devlogs', '/jams', '/playtests', '/playtest', '/teams', '/store', '/shop', '/premium', '/payments', '/me/subscription', '/ads', '/wishlist', '/players'];
export function schoolClosed(path: string) {
  return SCHOOL_CLOSED.some((p) => path === p || path.startsWith(`${p}/`)) || /^\/games\/[^/]+\/(reviews|comments)/.test(path);
}

/** Browsers on a tenant host call the API from that origin. */
export async function tenantOrigins(db: pg.Pool) {
  return (await activeTenants(db)).flatMap((t) => t.hosts.flatMap((h) => [`https://${h}`, ...(process.env.NODE_ENV === 'production' ? [] : [`http://${h}`])]));
}
