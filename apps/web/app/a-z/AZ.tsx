import Link from 'next/link';
import { getJson } from '@/lib/server-api';
import type { GameCard } from '@/lib/types';
import { GameGrid } from '@/components/GameCard';

const LETTERS = ['0-9', ...'abcdefghijklmnopqrstuvwxyz'.split('')];

/** A–Z directory (GAP-M01): stable crawlable URLs; letters without games are shown but disabled. */
export async function AZ({ letter }: { letter?: string }) {
  const { letters } = await getJson<{ letters: { letter: string; n: number }[] }>('/directory', 300);
  const has = new Set(letters.map((l) => l.letter.toLowerCase()));
  const games = letter ? (await getJson<{ items: GameCard[] }>(`/games?letter=${letter}&sort=title&limit=100`)).items : [];
  return (
    <>
      <h1>{letter ? `Games: ${letter.toUpperCase()}` : 'Games A–Z'}</h1>
      <nav className="az" aria-label="Letters">
        {LETTERS.map((l) => has.has(l) ? (
          <Link key={l} href={`/a-z/${l}`} aria-current={l === letter ? 'page' : undefined} aria-label={`Games starting with ${l.toUpperCase()}`}>{l.toUpperCase()}</Link>
        ) : <span key={l} aria-label={`No games starting with ${l.toUpperCase()}`}>{l.toUpperCase()}</span>)}
      </nav>
      <div style={{ marginTop: 24 }}>
        {letter ? <GameGrid games={games} empty="No games start with this letter yet." /> : <p className="muted">Choose a letter to browse.</p>}
      </div>
    </>
  );
}
