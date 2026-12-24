import type { Request } from 'express';
import type pg from 'pg';
import { config } from '../config';

const CODE = /^[A-Z]{2}$/;

/**
 * The viewer's territory for licence checks (LIC-002): the country on their profile, else a trusted CDN header
 * when one is configured, else unknown. Unknown viewers only see WORLD-licensed games.
 */
export async function viewerCountry(db: pg.Pool | pg.PoolClient, req: Request): Promise<string | null> {
  if (req.user) {
    const u = await db.query<{ country: string | null }>('SELECT country FROM users WHERE id=$1', [req.user.id]);
    const c = u.rows[0]?.country?.toUpperCase();
    if (c && CODE.test(c)) return c;
  }
  if (config.geoHeader) {
    const h = String(req.headers[config.geoHeader] ?? '').toUpperCase();
    if (CODE.test(h) && h !== 'XX' && h !== 'T1') return h;
  }
  return null;
}

/** SQL condition for a games alias. The country is validated to two capital letters before it is inlined. */
export function rightsSql(country: string | null, alias = 'g'): string {
  const c = country && CODE.test(country) ? `'${country}'` : 'NULL';
  return `rights_ok(${alias}.licence_id, ${c})`;
}

/** Rights and tenant scope together (LIC-002, I18N-002): what this viewer may see in the catalogue. */
export async function scopeSql(db: pg.Pool | pg.PoolClient, req: Request, alias = 'g'): Promise<string> {
  const { requestTenant, tenantSql } = await import('./tenants');
  return `${rightsSql(await viewerCountry(db, req), alias)} AND ${tenantSql(await requestTenant(db, req), alias)}`;
}
