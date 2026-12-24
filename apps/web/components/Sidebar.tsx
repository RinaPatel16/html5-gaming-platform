import Link from 'next/link';
import { getJson } from '@/lib/server-api';
import type { Category } from '@/lib/types';
import { getLocale } from '@/lib/locale-server';
import { getTenant } from '@/lib/tenant';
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
  ['/concierge', '🧭', 'nav.concierge'],
  ['/swipe', '📱', 'nav.swipe'],
  ['/profile', '⭐', 'nav.profile'],
] as const satisfies readonly (readonly [string, string, MessageKey])[];

/** CMP-003: social and community areas are closed on school sites. */
const SCHOOL_HIDDEN = new Set<string>(['/friends', '/forums', '/community', '/groups', '/playlists']);

const ICONS: Record<string, string> = { arcade: '👾', puzzle: '🧩', brain: '🧠', maths: '➗', action: '⚡', casual: '☕', educational: '🎓', family: '👪', '2d': '🟪' };

export async function Sidebar() {
  const locale = await getLocale(); const t = translator(locale); const h = (p: string) => localePath(locale, p);
  const school = (await getTenant())?.profile === 'school';
  let cats: Category[] = [];
  try { cats = (await getJson<{ items: Category[] }>('/categories', 300)).items.filter((c) => c.gameCount > 0); } catch { /* API down: render nav without categories */ }
  return (
    <nav className="sidebar" aria-label={t('nav.main')}>
      {MAIN.filter(([href]) => !(school && SCHOOL_HIDDEN.has(href))).map(([href, icon, label]) => <Link key={href} href={h(href)}><span aria-hidden>{icon}</span>{t(label)}</Link>)}
      <h3>{t('nav.categories')}</h3>
      {cats.map((c) => <Link key={c.slug} href={h(`/category/${c.slug}`)}><span aria-hidden>{ICONS[c.slug] ?? '•'}</span>{c.name}</Link>)}
      <Link href={h('/categories')}><span aria-hidden>➕</span>{t('nav.allCategories')}</Link>
    </nav>
  );
}
