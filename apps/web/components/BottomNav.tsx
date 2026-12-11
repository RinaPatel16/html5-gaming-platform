'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const ITEMS = [
  ['/', '🏠', 'Home'],
  ['/games', '🎮', 'Games'],
  ['/daily', '📅', 'Daily'],
  ['/leaderboards', '🏆', 'Ranks'],
  ['/profile', '⭐', 'Me'],
] as const;

export function BottomNav() {
  const path = usePathname();
  return (
    <nav className="bottom-nav" aria-label="Primary">
      {ITEMS.map(([href, icon, label]) => {
        const active = href === '/' ? path === '/' : path.startsWith(href);
        return (
          <Link key={href} href={href} aria-current={active ? 'page' : undefined}>
            <span aria-hidden>{icon}</span>{label}
          </Link>
        );
      })}
    </nav>
  );
}
