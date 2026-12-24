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

export function proxy(request: NextRequest) {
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
    "frame-ancestors 'none'",
  ].join('; ');
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('x-locale', locale);
  requestHeaders.set('x-pathname', split.path);
  requestHeaders.set('Content-Security-Policy', csp);
  const response = split.locale
    ? NextResponse.rewrite(new URL(split.path + request.nextUrl.search, request.url), { request: { headers: requestHeaders } })
    : NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  matcher: [{
    source: '/((?!_next/static|_next/image|favicon.ico|icon.svg|manifest.webmanifest|robots.txt|sitemap.xml|\\.well-known).*)',
    missing: [{ type: 'header', key: 'next-router-prefetch' }, { type: 'header', key: 'purpose', value: 'prefetch' }],
  },
  // Language-prefixed pages must always be rewritten, prefetches included, or a prefetch would find no page.
  '/(hi|gu|ar|es|fr|pt)', '/(hi|gu|ar|es|fr|pt)/:path*'],
};
