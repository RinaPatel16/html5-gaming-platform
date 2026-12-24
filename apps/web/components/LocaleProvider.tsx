'use client';
import { createContext, useContext } from 'react';
import { DEFAULT_LOCALE, localePath, stripLocale, translator, type Locale } from '@/lib/i18n';

const Ctx = createContext<Locale>(DEFAULT_LOCALE);
export function LocaleProvider({ locale, children }: { locale: Locale; children: React.ReactNode }) {
  return <Ctx.Provider value={locale}>{children}</Ctx.Provider>;
}
export const useLocale = () => useContext(Ctx);
export function useT() { return translator(useContext(Ctx)); }
/** Link target in the current language. */
export function useHref() { const l = useContext(Ctx); return (p: string) => localePath(l, p); }
/** The page path without its language prefix. */
export const barePath = (p: string) => stripLocale(p).path;
