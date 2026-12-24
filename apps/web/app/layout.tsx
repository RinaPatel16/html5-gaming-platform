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
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: prefsScript }} />
      </head>
      <body>
        <a className="skip" href="#main">Skip to content</a>
        <ServiceWorker />
        <PageViews />
        <header className="header">
          <Link href="/" className="logo" aria-label={`${BRAND} home`}>
            <span className="logo-mark" aria-hidden>◎</span>
            <span className="hide-mobile">{BRAND}</span>
          </Link>
          <SearchBox />
          <HeaderActions />
        </header>
        <div className="layout">
          <Sidebar />
          <div>
            <main id="main">{children}</main>
            <footer className="footer">
              <nav aria-label="Footer">
                <Link href="/about">About</Link>
                <Link href="/help">Help &amp; FAQ</Link>
                <Link href="/support">Support</Link>
                <Link href="/guides">Game guides</Link>
                <Link href="/newsletter">Newsletter</Link>
                <Link href="/accessibility">Accessibility</Link>
                <Link href="/parents">For parents</Link>
                <Link href="/guidelines">Community guidelines</Link>
                <Link href="/privacy">Privacy</Link>
                <Link href="/terms">Terms</Link>
                <Link href="/cookies">Cookies</Link>
                <Link href="/copyright">Copyright &amp; reporting</Link>
                <Link href="/privacy-choices">Privacy choices</Link>
                <Link href="/security">Security</Link>
                <Link href="/developers">For developers</Link>
                <Link href="/jams">Game jams</Link>
                <Link href="/playtests">Try new games</Link>
                <Link href="/create">Create</Link>
                <Link href="/roadmap">Roadmap</Link>
                <Link href="/performance">Performance Lab</Link>
                <Link href="/premium">Premium</Link>
                <Link href="/shop">Shop</Link>
                <Link href="/press">Press</Link>
                <Link href="/developers">For developers</Link>
                <Link href="/status">Service status</Link>
              </nav>
              <p>© {new Date().getUTCFullYear()} {BRAND}. Free-to-play. No real-money gaming, ever. Virtual rewards have no cash value.</p>
            </footer>
          </div>
        </div>
        <BottomNav />
      </body>
    </html>
  );
}
