import 'server-only';
import { API_INTERNAL_URL } from './config';

export class NotFoundError extends Error {}

/** Server-side fetch of public data (SSR/SSG). Personal data is always fetched client-side with credentials. */
export async function getJson<T>(path: string, revalidate = 30): Promise<T> {
  // White-label sites (I18N-002): the API scopes the catalogue to the tenant. The tenant is also in the address so
  // cached answers for different sites never mix.
  let tenant: string | null = null;
  try { tenant = (await (await import('next/headers')).headers()).get('x-tenant'); } catch { /* outside a request */ }
  const url = `${API_INTERNAL_URL}/api/v1${path}${tenant ? `${path.includes('?') ? '&' : '?'}_tenant=${tenant}` : ''}`;
  const res = await fetch(url, { next: { revalidate }, headers: tenant ? { 'x-h5-tenant': tenant } : {} });
  if (res.status === 404) throw new NotFoundError(path);
  if (!res.ok) throw new Error(`API ${res.status} for ${path}`);
  return (await res.json()) as T;
}
