import type { Metadata } from 'next';
import Link from 'next/link';
import { getJson } from '@/lib/server-api';
import type { GameCard } from '@/lib/types';
import { Leaderboard } from '@/components/Leaderboard';

export const metadata: Metadata = { title: 'Leaderboards', description: 'Fair leaderboards: replay-verified scores, practice and hint-assisted runs excluded.' };

export default async function Page({ searchParams }: { searchParams: Promise<{ game?: string }> }) {
  const { items } = await getJson<{ items: GameCard[] }>('/games?sort=title&limit=100');
  const sp = await searchParams;
  const current = items.find((g) => g.slug === sp.game) ?? items[0];
  return (
    <>
      <h1>Leaderboards</h1>
      <div className="notice" style={{ marginBottom: 16 }}>
        <b>Fair Play:</b> scores from replay-verified games are re-simulated on our server before they count. Practice runs and runs that used hints never rank. Ties go to whoever reached the score first.
      </div>
      <nav className="chips" aria-label="Choose a game" style={{ marginBottom: 16 }}>
        {items.map((g) => <Link key={g.slug} className={`chip ${g.slug === current?.slug ? 'active' : ''}`} aria-current={g.slug === current?.slug} href={`/leaderboards?game=${g.slug}`}>{g.title}</Link>)}
      </nav>
      {current && (
        <div style={{ maxWidth: 640 }}>
          <Leaderboard key={current.slug} slug={current.slug} hasDaily={current.capabilities.includes('daily')} />
          <p style={{ marginTop: 12 }}><Link className="btn" href={`/game/${current.slug}`}>▶ Play {current.title}</Link></p>
        </div>
      )}
    </>
  );
}
