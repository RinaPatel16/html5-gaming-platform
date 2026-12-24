import type { Metadata } from 'next';
import { BRAND } from '@/lib/config';
import { getJson } from '@/lib/server-api';
import type { GameCard } from '@/lib/types';
import { BigGrid } from '@/components/BigScreen';

export const metadata: Metadata = { title: 'Kiosk', robots: { index: false } };

/**
 * Kiosk mode (MKT-010) for a shop, library or event screen: touch-friendly tiles, practice play only, no sign-in, and
 * each game returns here after a few idle minutes so the next visitor starts fresh. ?collection=<slug> limits the games.
 */
export default async function KioskPage({ searchParams }: { searchParams: Promise<{ collection?: string }> }) {
  const { collection } = await searchParams;
  let items: GameCard[];
  if (collection && /^[a-z0-9-]{2,60}$/.test(collection)) {
    items = await getJson<{ games: GameCard[] }>(`/collections/${collection}`, 120).then((c) => c.games).catch(() => [] as GameCard[]);
  } else items = (await getJson<{ items: GameCard[] }>('/games?limit=24&sort=popular&device=mobile', 120)).items;
  return (
    <div className="big-screen stack">
      <h1>Play a game</h1>
      <p className="muted">Tap a game to play. Free, no sign-in. Games by {BRAND}.</p>
      <BigGrid games={items} base="/kiosk/play" label="Games" />
    </div>
  );
}
