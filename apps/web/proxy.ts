import { NextResponse, type NextRequest } from 'next/server';
import { DEFAULT_LOCALE, LOCALE_COOKIE, isLocale, localePath, stripLocale, type Locale } from './lib/i18n';

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const GAMES = process.env.NEXT_PUBLIC_GAMES_ORIGIN ?? 'http://localhost:4100';

/**
 * Nonce-based CSP (SEC-011): every page response gets a fresh nonce; only scripts carrying it (and scripts they load,
 * via 'strict-dynamic') can run, so injected inline script is blocked. Styles still allow inline style attributes,
 * which React uses for layout; style attributes cannot run code.
 */
/**
 * Separate admin site (FND-016). With ADMIN_ORIGIN set (read at run time), the player site sends /admin there; an instance
 * started with ADMIN_SITE=1 is the admin site and serves only staff pages and sign-in. The API answers staff calls only
 * from that origin.
 */
const ADMIN_ORIGIN = process.env.ADMIN_ORIGIN ?? '';
const WEB_ORIGIN = process.env.PLAYER_SITE_ORIGIN ?? 'http://localhost:3000';
const ADMIN_SITE = process.env.ADMIN_SITE === '1';
const ADMIN_PATHS = /^\/(admin|login|profile|offline)(\/|$)/;

/**
 * Embeds (MKT-007): /embed/<publisher>/... may be framed only by that publisher's allowed sites, read from the API and
 * kept for a minute. Every other page refuses framing.
 */
const API_INTERNAL = process.env.API_INTERNAL_URL ?? API;
const embedCache = new Map<string, { at: number; origins: string[] }>();
async function embedAncestors(publisher: string): Promise<string[]> {
  const hit = embedCache.get(publisher);
  if (hit && Date.now() - hit.at < 60_000) return hit.origins;
  let origins: string[] = [];
  try {
    const r = await fetch(`${API_INTERNAL}/api/v1/embed/${publisher}`, { cache: 'no-store', signal: AbortSignal.timeout(3000) });
    if (r.ok) origins = ((await r.json()) as { allowedOrigins?: string[] }).allowedOrigins?.filter((o) => /^https?:\/\/[a-z0-9.:-]+$/i.test(o)) ?? [];
  } catch { /* API down: refuse framing */ }
  if (embedCache.size > 500) embedCache.clear();
  embedCache.set(publisher, { at: Date.now(), origins });
  return origins;
}

/** White-label sites (I18N-002): a request on a tenant's host is marked with the tenant, looked up in the API. */
const MAIN_HOST = new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000').host;
const tenantCache = new Map<string, { at: number; slug: string | null; school: boolean }>();
async function tenantFor(host: string): Promise<{ slug: string; school: boolean } | null> {
  if (!host || host === MAIN_HOST || !/^[a-z0-9.:-]{3,120}$/i.test(host)) return null;
  const hit = tenantCache.get(host);
  if (hit && Date.now() - hit.at < 30_000) return hit.slug ? { slug: hit.slug, school: hit.school } : null;
  let slug: string | null = null; let school = false;
  try {
    const r = await fetch(`${API_INTERNAL}/api/v1/tenants/resolve?host=${encodeURIComponent(host.toLowerCase())}`, { cache: 'no-store', signal: AbortSignal.timeout(3000) });
    if (r.ok) { const t = ((await r.json()) as { tenant: { slug: string; profile?: string } | null }).tenant; slug = t?.slug ?? null; school = t?.profile === 'school'; }
  } catch { /* API down: main site */ }
  if (tenantCache.size > 500) tenantCache.clear();
  tenantCache.set(host, { at: Date.now(), slug, school });
  return slug ? { slug, school } : null;
}
/** CMP-003: pages closed on a school site (social, community, user content, shopping). */
const SCHOOL_CLOSED = /^\/(friends|forums|community|groups|playlists|room|rooms|creations|create|store|shop|premium|checkout|jams|playtests|marketplace|publishers|developers|feed|players)(\/|$)/;

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (ADMIN_ORIGIN && !ADMIN_SITE && path.startsWith('/admin')) return NextResponse.redirect(new URL(path + request.nextUrl.search, ADMIN_ORIGIN));
  if (ADMIN_SITE && !ADMIN_PATHS.test(path)) return NextResponse.redirect(new URL(path === '/' ? '/admin' : path + request.nextUrl.search, path === '/' ? ADMIN_ORIGIN || request.url : WEB_ORIGIN));
  // Languages (I18N-001, SEO-004): /hi/games is the Hindi version of /games. English has no prefix. A saved choice
  // (cookie) sends an unprefixed page address to the chosen language; search engines, which keep no cookie, see English.
  const split = stripLocale(path);
  let locale: Locale = split.locale ?? DEFAULT_LOCALE;
  if (!split.locale && !path.includes('.') && !ADMIN_SITE) {
    const saved = request.cookies.get(LOCALE_COOKIE)?.value;
    if (isLocale(saved) && saved !== DEFAULT_LOCALE && request.method === 'GET') {
      const to = request.nextUrl.clone(); to.pathname = localePath(saved, path);
      return NextResponse.redirect(to);
    }
  }
  if (!isLocale(locale)) locale = DEFAULT_LOCALE;
  const embed = /^\/embed\/([a-z0-9-]{3,40})(\/|$)/.exec(split.path);
  const ancestors = embed ? await embedAncestors(embed[1]!) : [];
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const isDev = process.env.NODE_ENV === 'development';
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${GAMES} ${API}`, // API serves moderated player screenshots (SOC-016)
    `media-src 'self' blob: ${GAMES} ${API}`,
    `connect-src 'self' ${API}${isDev ? ' ws:' : ''}`,
    // The SDK inspector (DEV-008) frames a developer's own build from their machine or an https address.
    `frame-src ${GAMES}${request.nextUrl.pathname.startsWith('/developers/inspector') ? ' http://localhost:* http://127.0.0.1:* https:' : ''}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    `frame-ancestors ${ancestors.length ? ancestors.join(' ') : "'none'"}`,
  ].join('; ');
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('x-locale', locale);
  requestHeaders.set('x-pathname', split.path);
  const tenant = await tenantFor(request.headers.get('host') ?? '');
  if (tenant) requestHeaders.set('x-tenant', tenant.slug); else requestHeaders.delete('x-tenant');
  if (tenant?.school && SCHOOL_CLOSED.test(split.path)) return new NextResponse('This page is not available on a school site.', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  requestHeaders.set('Content-Security-Policy', csp);
  const response = split.locale
    ? NextResponse.rewrite(new URL(split.path + request.nextUrl.search, request.url), { request: { headers: requestHeaders } })
    : NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  matcher: [{
    source: '/((?!api/v1/|_next/static|_next/image|favicon.ico|icon.svg|manifest.webmanifest|robots.txt|sitemap.xml|\\.well-known).*)',
    missing: [{ type: 'header', key: 'next-router-prefetch' }, { type: 'header', key: 'purpose', value: 'prefetch' }],
  },
  // Language-prefixed pages must always be rewritten, prefetches included, or a prefetch would find no page.
  '/(hi|gu|ar|es|fr|pt)', '/(hi|gu|ar|es|fr|pt)/:path*'],
};
