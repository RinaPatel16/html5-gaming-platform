import Link from 'next/link';
import { getJson } from '@/lib/server-api';
import type { Category } from '@/lib/types';

const MAIN = [
  ['/', '🏠', 'Home'],
  ['/games', '🎮', 'All games'],
  ['/daily', '📅', 'Daily challenges'],
  ['/quests', '🎯', 'Quests'],
  ['/events', '🎉', 'Events'],
  ['/season', '❄️', 'Season'],
  ['/tournaments', '🥇', 'Tournaments'],
  ['/collections', '📚', 'Collections'],
  ['/leaderboards', '🏆', 'Leaderboards'],
  ['/rankings', '📊', 'Rankings'],
  ['/friends', '🤝', 'Friends'],
  ['/forums', '💬', 'Forums'],
  ['/community', '🗳️', 'Polls & ideas'],
  ['/groups', '🛡️', 'Teams & clubs'],
  ['/upcoming', '🗓️', 'Coming soon'],
  ['/playlists', '🎶', 'My playlists'],
  ['/family', '👪', 'Family'],
  ['/a-z', '🔤', 'A–Z'],
  ['/profile', '⭐', 'My profile'],
] as const;

const ICONS: Record<string, string> = { arcade: '👾', puzzle: '🧩', brain: '🧠', maths: '➗', action: '⚡', casual: '☕', educational: '🎓', family: '👪', '2d': '🟪' };

export async function Sidebar() {
  let cats: Category[] = [];
  try { cats = (await getJson<{ items: Category[] }>('/categories', 300)).items.filter((c) => c.gameCount > 0); } catch { /* API down: render nav without categories */ }
  return (
    <nav className="sidebar" aria-label="Main">
      {MAIN.map(([href, icon, label]) => <Link key={href} href={href}><span aria-hidden>{icon}</span>{label}</Link>)}
      <h3>Categories</h3>
      {cats.map((c) => <Link key={c.slug} href={`/category/${c.slug}`}><span aria-hidden>{ICONS[c.slug] ?? '•'}</span>{c.name}</Link>)}
      <Link href="/categories"><span aria-hidden>➕</span>All categories</Link>
    </nav>
  );
}
