import Link from 'next/link';
import type { HomeSection } from '@/lib/types';

/** Game of the Day (INN-018): one game for everyone today, with the honest reason it was picked. */
export function GameOfTheDay({ section }: { section: HomeSection }) {
  const g = section.games[0];
  if (!g) return null;
  return (
    <section className="section card" aria-labelledby="gotd-h" style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={g.thumbnailUrl} alt="" width={160} height={120} style={{ borderRadius: 8 }} />
      <div style={{ flex: 1, minWidth: 200 }}>
        <h2 id="gotd-h" style={{ marginTop: 0 }}>🌟 {section.title}: {g.title}</h2>
        <p>{g.shortDescription}</p>
        <p className="muted small">{section.why}</p>
        <Link className="btn" href={`/game/${g.slug}`}>▶ Play {g.title}</Link>
      </div>
    </section>
  );
}
