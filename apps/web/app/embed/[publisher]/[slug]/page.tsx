import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { BRAND } from '@/lib/config';
import { embedConfig } from '@/lib/embed';
import { getJson } from '@/lib/server-api';
import type { GameDetail } from '@/lib/types';
import { EmbedPlayer } from './EmbedPlayer';

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Instant Game Widget (MKT-007): one game, playable inside a partner page on an allowed site. */
export default async function EmbedGamePage({ params }: { params: Promise<{ publisher: string; slug: string }> }) {
  const { publisher, slug } = await params;
  const cfg = await embedConfig(publisher);
  if (!cfg || !cfg.games.some((g) => g.slug === slug)) notFound();
  const g = await getJson<GameDetail>(`/games/${slug}`, 60);
  return (
    <div className="embed stack">
      <EmbedPlayer publisher={publisher} game={{ slug: g.slug, title: g.title, entryUrl: g.entryUrl, gamesOrigin: g.gamesOrigin, orientation: g.orientation, capabilities: g.capabilities }} />
      <p className="small muted row" style={{ justifyContent: 'space-between' }}>
        <span>{g.title} on {BRAND}</span>
        <a href={`/game/${g.slug}`} target="_blank" rel="noopener">More games</a>
      </p>
    </div>
  );
}
