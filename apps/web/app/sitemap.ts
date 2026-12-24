import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/config';
import { getJson } from '@/lib/server-api';
import { GUIDES } from '@/lib/guides';
import type { Category, GameCard } from '@/lib/types';
import { LOCALES, localePath } from '@/lib/i18n';

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const statics = ['', '/games', '/categories', '/a-z', '/daily', '/quests', '/events', '/season', '/tournaments', '/rankings', '/forums', '/community', '/groups', '/upcoming', '/family', '/performance', '/collections', '/leaderboards', '/about', '/help', '/support', '/guides', '/newsletter', '/press', '/accessibility', '/parents', '/developers', '/educators', '/concierge', '/swipe', '/retro', '/roadmap', '/security', '/privacy-choices'];
  const out: MetadataRoute.Sitemap = statics.map((p) => ({ url: `${SITE_URL}${p}`, changeFrequency: 'daily', priority: p === '' ? 1 : 0.6 }));
  GUIDES.forEach((g) => out.push({ url: `${SITE_URL}/guides/${g.slug}`, lastModified: g.updated, changeFrequency: 'monthly', priority: 0.5 }));
  try {
    const [games, cats, dir] = await Promise.all([
      getJson<{ items: GameCard[] }>('/games?limit=100&sort=title', 3600),
      getJson<{ items: Category[] }>('/categories', 3600),
      getJson<{ letters: { letter: string }[] }>('/directory', 3600),
    ]);
    games.items.forEach((g) => out.push({ url: `${SITE_URL}/game/${g.slug}`, changeFrequency: 'weekly', priority: 0.8 }));
    cats.items.filter((c) => c.gameCount > 0).forEach((c) => out.push({ url: `${SITE_URL}/category/${c.slug}`, changeFrequency: 'weekly', priority: 0.7 }));
    dir.letters.forEach((l) => out.push({ url: `${SITE_URL}/a-z/${l.letter.toLowerCase()}`, changeFrequency: 'weekly', priority: 0.4 }));
  } catch { /* API unavailable: static entries only */ }
  // SEO-004: each page lists its language versions (hreflang); English is the default.
  return out.map((e) => {
    const path = e.url.slice(SITE_URL.length) || '/';
    return { ...e, alternates: { languages: Object.fromEntries([...LOCALES.map((l) => [l, SITE_URL + localePath(l, path)]), ['x-default', SITE_URL + path]]) } };
  });
}
