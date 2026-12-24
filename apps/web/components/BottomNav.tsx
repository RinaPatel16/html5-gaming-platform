'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { barePath, useHref, useT } from './LocaleProvider';

const ITEMS = [
  ['/', '🏠', 'nav.home'],
  ['/games', '🎮', 'bottom.games'],
  ['/daily', '📅', 'bottom.daily'],
  ['/leaderboards', '🏆', 'bottom.ranks'],
  ['/profile', '⭐', 'bottom.me'],
] as const;

export function BottomNav() {
  const path = barePath(usePathname());
  const t = useT(); const h = useHref();
  return (
    <nav className="bottom-nav" aria-label="Primary">
      {ITEMS.map(([href, icon, label]) => {
        const active = href === '/' ? path === '/' : path.startsWith(href);
        return (
          <Link key={href} href={h(href)} aria-current={active ? 'page' : undefined}>
            <span aria-hidden>{icon}</span>{t(label)}
          </Link>
        );
      })}
    </nav>
  );
}
