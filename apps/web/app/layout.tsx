import { HydrationGate } from '@/components/HydrationGate';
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
import { NativeShell } from '@/components/NativeShell';
import { LocaleProvider } from '@/components/LocaleProvider';
import { LanguageSelect } from '@/components/LanguageSelect';
import { getLocale, hreflangLinks } from '@/lib/locale-server';
import { getTenant } from '@/lib/tenant';
import { dirOf, localePath, translator, type MessageKey } from '@/lib/i18n';

const FOOTER: [string, MessageKey][] = [
  ['/about', 'footer.about'], ['/help', 'footer.help'], ['/support', 'footer.support'], ['/guides', 'footer.guides'], ['/newsletter', 'footer.newsletter'],
  ['/accessibility', 'footer.accessibility'], ['/parents', 'footer.parents'], ['/guidelines', 'footer.guidelines'], ['/privacy', 'footer.privacy'], ['/terms', 'footer.terms'],
  ['/cookies', 'footer.cookies'], ['/copyright', 'footer.copyright'], ['/privacy-choices', 'footer.privacyChoices'], ['/security', 'footer.security'], ['/developers', 'footer.developers'], ['/educators', 'footer.educators'],
  ['/jams', 'footer.jams'], ['/playtests', 'footer.playtests'], ['/create', 'footer.create'], ['/roadmap', 'footer.roadmap'], ['/performance', 'footer.performance'],
  ['/premium', 'footer.premium'], ['/shop', 'footer.shop'], ['/press', 'footer.press'], ['/status', 'footer.status'],
];

export async function generateMetadata(): Promise<Metadata> {
  const tenant = await getTenant();
  const name = tenant?.name ?? BRAND;
  return {
  metadataBase: new URL(SITE_URL),
  title: { default: tenant ? `${name}: ${tenant.theme.tagline ?? 'free browser games'}` : `${BRAND}: free browser games, instantly`, template: `%s · ${name}` },
  description: 'Play original, fair and fast-loading browser games instantly. No downloads, no sign-up required.',
  manifest: '/manifest.webmanifest',
  openGraph: { siteName: name, type: 'website' },
  icons: { icon: '/icon.svg' },
  // CMP-003: school sites are for the school's own network, so search engines are asked not to list them.
  ...(tenant?.profile === 'school' ? { robots: { index: false, follow: false } } : {}),
  };
}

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
  const tenant = await getTenant();
  const brand = tenant?.name ?? BRAND;
  // A tenant's colours (contrast-checked when staff save them) replace the main brand colours.
  const tenantStyle = tenant ? ({ ...(tenant.theme.brand ? { '--brand': tenant.theme.brand } : {}), ...(tenant.theme.accent ? { '--accent': tenant.theme.accent, '--brand-2': tenant.theme.accent } : {}) } as React.CSSProperties) : undefined;
  // Embeds, TV and kiosk screens (MKT-007, MKT-010) show only the page, without the site header, menus and footer.
  const bare = /^\/(embed|tv|kiosk|pad)(\/|$)/.test((await headers()).get('x-pathname') ?? '');
  return (
    <html lang={locale} dir={dirOf(locale)} suppressHydrationWarning data-tenant={tenant?.slug} data-skin={tenant?.skin ? JSON.stringify(tenant.skin) : undefined} style={tenantStyle}>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: prefsScript }} />
        {alternates.map((a) => <link key={a.hrefLang} rel="alternate" hrefLang={a.hrefLang} href={a.href} />)}
      </head>
      <body>
        <LocaleProvider locale={locale}>
        {bare ? <main id="main" className="bare"><HydrationGate>{children}</HydrationGate></main> : <>
        <a className="skip" href="#main">{t('skip')}</a>
        <ServiceWorker />
        <PageViews />
        <header className="header">
          <Link href={h('/')} className="logo" aria-label={`${brand} ${t('home.aria')}`}>
            <span className="logo-mark" aria-hidden>◎</span>
            <span className="hide-mobile">{brand}</span>
          </Link>
          <SearchBox />
          <HeaderActions />
        </header>
        <div className="layout">
          <Sidebar />
          <div>
            {/* Page bodies are English for now: say so, so screen readers and text direction stay right (I18N-001). */}
            <main id="main" {...(locale !== 'en' ? { lang: 'en', dir: 'ltr' } : {})}><HydrationGate>{children}</HydrationGate></main>
            <footer className="footer">
              <nav aria-label={t('footer.nav')}>
                {FOOTER.map(([href, key]) => <Link key={href} href={h(href)}>{t(key)}</Link>)}
              </nav>
              <LanguageSelect />
              <p>© {new Date().getUTCFullYear()} {brand}. {t('footer.line')}{tenant && <> Games by {BRAND}.</>}</p>{locale !== 'en' && <p className="small muted">{t('lang.draft')}</p>}
            </footer>
          </div>
        </div>
        <BottomNav />
        <NativeShell />
        </>}
        </LocaleProvider>
      </body>
    </html>
  );
}
