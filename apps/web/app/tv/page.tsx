import type { Metadata } from 'next';
import { BRAND } from '@/lib/config';
import { getJson } from '@/lib/server-api';
import type { GameCard } from '@/lib/types';
import { BigGrid } from '@/components/BigScreen';

export const metadata: Metadata = { title: 'TV mode', robots: { index: false } };

/** TV mode (MKT-010): games that work with a keyboard or gamepad, on large tiles for a remote. */
export default async function TvPage() {
  const { items } = await getJson<{ items: GameCard[] }>('/games?limit=48&sort=popular&input=keyboard', 120);
  return (
    <div className="big-screen stack">
      <h1>{BRAND} on TV</h1>
      <p className="muted">Use the arrow keys on your remote or keyboard, then press OK or Enter.</p>
      <BigGrid games={items} base="/tv/play" label="Games" />
    </div>
  );
}
