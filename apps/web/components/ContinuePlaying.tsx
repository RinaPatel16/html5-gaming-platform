'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, getMe } from '@/lib/client-api';
import type { GameCard } from '@/lib/types';

/** Personal row, fetched client-side so public pages stay cacheable. */
export function ContinuePlaying() {
  const [games, setGames] = useState<GameCard[]>([]);
  useEffect(() => {
    getMe().then((me) => me && api<{ items: GameCard[] }>('/me/recent').then((r) => setGames(r.items.slice(0, 8)))).catch(() => undefined);
  }, []);
  if (!games.length) return null;
  return (
    <section className="section" aria-labelledby="continue">
      <div className="section-head"><h2 id="continue">Continue playing</h2><Link className="small" href="/profile#recent">History →</Link></div>
      <div className="chips">
        {games.map((g) => <Link key={g.slug} className="chip" href={`/game/${g.slug}`}>▶ {g.title}</Link>)}
      </div>
    </section>
  );
}
