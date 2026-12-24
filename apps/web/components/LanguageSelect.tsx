'use client';
import { usePathname } from 'next/navigation';
import { LOCALES, LOCALE_COOKIE, LOCALE_NAMES, localePath, type Locale } from '@/lib/i18n';
import { barePath, useLocale, useT } from './LocaleProvider';

/** Language selector (DIS-005). The choice is kept in a cookie for a year, so the next visit opens in it. */
export function LanguageSelect() {
  const locale = useLocale();
  const t = useT();
  const path = usePathname();
  const change = (l: Locale) => {
    document.cookie = `${LOCALE_COOKIE}=${l}; path=/; max-age=31536000; samesite=lax`;
    try { localStorage.setItem(LOCALE_COOKIE, l); } catch { /* storage blocked */ }
    window.location.assign(localePath(l, barePath(path)) + window.location.search);
  };
  return (
    <label className="lang-select small">
      <span>{t('lang.label')}</span>{' '}
      <select value={locale} onChange={(e) => change(e.target.value as Locale)} data-testid="language-select">
        {LOCALES.map((l) => <option key={l} value={l} lang={l}>{LOCALE_NAMES[l]}</option>)}
      </select>
    </label>
  );
}
