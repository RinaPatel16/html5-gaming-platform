import 'server-only';
import { headers } from 'next/headers';
import { getJson } from './server-api';

export interface TenantConfig { slug: string; name: string; theme: { brand?: string; accent?: string; tagline?: string }; skin: { primary: string; accent: string; label: string } | null; defaultLocale: string; gameScope: 'all' | 'list'; ads: boolean; profile?: 'standard' | 'school' }

/** The white-label site this request is for (I18N-002), or null on the main site. */
export async function getTenant(): Promise<TenantConfig | null> {
  const slug = (await headers()).get('x-tenant');
  if (!slug) return null;
  try { return await getJson<TenantConfig>(`/tenants/${slug}`, 30); } catch { return null; }
}
