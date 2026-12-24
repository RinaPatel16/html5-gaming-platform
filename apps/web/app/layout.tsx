import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { ServiceWorker } from '@/components/ServiceWorker';
import { PageViews } from '@/components/PageViews';
import { headers } from 'next/headers';
import './globals.css';
import { BRAND, SITE_URL } from '@/lib/config';
import { SearchBox } from '@/components/SearchBox';
import { HeaderActions } from '@/components/HeaderActions';
import { BottomNav } from '@/components/BottomNav';
import { Sidebar } from '@/components/Sidebar';
import { LocaleProvider } from '@/components/LocaleProvider';
import { LanguageSelect } from '@/components/LanguageSelect';
import { getLocale, hreflangLinks } from '@/lib/locale-server';
import { dirOf, localePath, translator, type MessageKey } from '@/lib/i18n';

const FOOTER: [string, MessageKey][] = [
  ['/about', 'footer.about'], ['/help', 'footer.help'], ['/support', 'footer.support'], ['/guides', 'footer.guides'], ['/newsletter', 'footer.newsletter'],
  ['/accessibility', 'footer.accessibility'], ['/parents', 'footer.parents'], ['/guidelines', 'footer.guidelines'], ['/privacy', 'footer.privacy'], ['/terms', 'footer.terms'],
  ['/cookies', 'footer.cookies'], ['/copyright', 'footer.copyright'], ['/privacy-choices', 'footer.privacyChoices'], ['/security', 'footer.security'], ['/developers', 'footer.developers'],
  ['/jams', 'footer.jams'], ['/playtests', 'footer.playtests'], ['/create', 'footer.create'], ['/roadmap', 'footer.roadmap'], ['/performance', 'footer.performance'],
  ['/premium', 'footer.premium'], ['/shop', 'footer.shop'], ['/press', 'footer.press'], ['/status', 'footer.status'],
];

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: `${BRAND}: free browser games, instantly`, template: `%s · ${BRAND}` },
  description: 'Play original, fair and fast-loading browser games instantly. No downloads, no sign-up required.',
  manifest: '/manifest.webmanifest',
  openGraph: { siteName: BRAND, type: 'website' },
  icons: { icon: '/icon.svg' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [{ media: '(prefers-color-scheme: light)', color: '#f6f3ff' }, { media: '(prefers-color-scheme: dark)', color: '#0e0b1a' }],
};

// Applies saved preferences before first paint to avoid a flash of the wrong theme.
const prefsScript = `try{var p=JSON.parse(localStorage.getItem('h5prefs')||'{}');var d=document.documentElement;if(p.theme&&p.theme!=='system')d.dataset.theme=p.theme;if(p.lite)d.dataset.lite='on';if(p.reducedMotion)d.dataset.motion='reduced';if(p.largeText)d.dataset.text='large';}catch(e){}`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get('x-nonce') ?? undefined; // SEC-011: also makes every page render per request
  const locale = await getLocale();
  const t = translator(locale); const h = (p: string) => localePath(locale, p);
  const alternates = await hreflangLinks();
  // Embeds, TV and kiosk screens (MKT-007, MKT-010) show only the page, without the site header, menus and footer.
  const bare = /^\/(embed|tv|kiosk)(\/|$)/.test((await headers()).get('x-pathname') ?? '');
  return (
    <html lang={locale} dir={dirOf(locale)} suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: prefsScript }} />
        {alternates.map((a) => <link key={a.hrefLang} rel="alternate" hrefLang={a.hrefLang} href={a.href} />)}
      </head>
      <body>
        <LocaleProvider locale={locale}>
        {bare ? <main id="main" className="bare">{children}</main> : <>
        <a className="skip" href="#main">{t('skip')}</a>
        <ServiceWorker />
        <PageViews />
        <header className="header">
          <Link href={h('/')} className="logo" aria-label={`${BRAND} ${t('home.aria')}`}>
            <span className="logo-mark" aria-hidden>◎</span>
            <span className="hide-mobile">{BRAND}</span>
          </Link>
          <SearchBox />
          <HeaderActions />
        </header>
        <div className="layout">
          <Sidebar />
          <div>
            {/* Page bodies are English for now: say so, so screen readers and text direction stay right (I18N-001). */}
            <main id="main" {...(locale !== 'en' ? { lang: 'en', dir: 'ltr' } : {})}>{children}</main>
            <footer className="footer">
              <nav aria-label={t('footer.nav')}>
                {FOOTER.map(([href, key]) => <Link key={href} href={h(href)}>{t(key)}</Link>)}
              </nav>
              <LanguageSelect />
              <p>© {new Date().getUTCFullYear()} {BRAND}. {t('footer.line')}</p>{locale !== 'en' && <p className="small muted">{t('lang.draft')}</p>}
            </footer>
          </div>
        </div>
        <BottomNav />
        </>}
        </LocaleProvider>
      </body>
    </html>
  );
}
