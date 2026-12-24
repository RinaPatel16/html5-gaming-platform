import Link from 'next/link';
import { getJson } from '@/lib/server-api';
import type { Category } from '@/lib/types';
import { getLocale } from '@/lib/locale-server';
import { localePath, translator, type MessageKey } from '@/lib/i18n';

const MAIN = [
  ['/', '🏠', 'nav.home'],
  ['/games', '🎮', 'nav.games'],
  ['/daily', '📅', 'nav.daily'],
  ['/quests', '🎯', 'nav.quests'],
  ['/events', '🎉', 'nav.events'],
  ['/season', '❄️', 'nav.season'],
  ['/tournaments', '🥇', 'nav.tournaments'],
  ['/collections', '📚', 'nav.collections'],
  ['/leaderboards', '🏆', 'nav.leaderboards'],
  ['/rankings', '📊', 'nav.rankings'],
  ['/friends', '🤝', 'nav.friends'],
  ['/forums', '💬', 'nav.forums'],
  ['/community', '🗳️', 'nav.community'],
  ['/groups', '🛡️', 'nav.groups'],
  ['/upcoming', '🗓️', 'nav.upcoming'],
  ['/playlists', '🎶', 'nav.playlists'],
  ['/family', '👪', 'nav.family'],
  ['/a-z', '🔤', 'nav.az'],
  ['/profile', '⭐', 'nav.profile'],
] as const satisfies readonly (readonly [string, string, MessageKey])[];

const ICONS: Record<string, string> = { arcade: '👾', puzzle: '🧩', brain: '🧠', maths: '➗', action: '⚡', casual: '☕', educational: '🎓', family: '👪', '2d': '🟪' };

export async function Sidebar() {
  const locale = await getLocale(); const t = translator(locale); const h = (p: string) => localePath(locale, p);
  let cats: Category[] = [];
  try { cats = (await getJson<{ items: Category[] }>('/categories', 300)).items.filter((c) => c.gameCount > 0); } catch { /* API down: render nav without categories */ }
  return (
    <nav className="sidebar" aria-label={t('nav.main')}>
      {MAIN.map(([href, icon, label]) => <Link key={href} href={h(href)}><span aria-hidden>{icon}</span>{t(label)}</Link>)}
      <h3>{t('nav.categories')}</h3>
      {cats.map((c) => <Link key={c.slug} href={h(`/category/${c.slug}`)}><span aria-hidden>{ICONS[c.slug] ?? '•'}</span>{c.name}</Link>)}
      <Link href={h('/categories')}><span aria-hidden>➕</span>{t('nav.allCategories')}</Link>
    </nav>
  );
}
