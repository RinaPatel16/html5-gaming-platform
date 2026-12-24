import { headers } from 'next/headers';
import { DEFAULT_LOCALE, LOCALES, isLocale, localePath, translator, type Locale } from './i18n';
import { SITE_URL } from './config';

/** The page's language, as the proxy worked it out from the address (I18N-001). */
export async function getLocale(): Promise<Locale> {
  const l = (await headers()).get('x-locale');
  return isLocale(l) ? l : DEFAULT_LOCALE;
}
export async function getT() { return translator(await getLocale()); }

/** Canonical for the page in its own language (SEO-004); hreflang links for all languages are added by the layout. */
export async function alt(path: string): Promise<{ canonical: string }> {
  return { canonical: localePath(await getLocale(), path) };
}

/** hreflang alternates for the current page: every language plus x-default (English). */
export async function hreflangLinks(): Promise<{ hrefLang: string; href: string }[]> {
  const path = (await headers()).get('x-pathname') ?? '/';
  return [...LOCALES.map((l) => ({ hrefLang: l, href: SITE_URL + localePath(l, path) })), { hrefLang: 'x-default', href: SITE_URL + path }];
}
