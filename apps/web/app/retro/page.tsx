import type { Metadata } from 'next';
import { getJson } from '@/lib/server-api';
import { GameGrid } from '@/components/GameCard';
import type { GameCard } from '@/lib/types';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Licensed retro collections', description: 'Classic games licensed from their rights holders.', alternates: await alt('/retro') };
}

/** DIS-027: collections that hold only games under a current third-party licence, each showing who licensed it. */
export default async function Page() {
  let cols: { slug: string; title: string; description: string; games: number }[] = [];
  try { cols = (await getJson<{ items: typeof cols }>('/collections?licensed=1', 60)).items.filter((c) => c.games > 0); } catch { cols = []; }
  const full = await Promise.all(cols.map((c) => getJson<{ slug: string; title: string; description: string; games: (GameCard & { licensedFrom?: string | null })[] }>(`/collections/${c.slug}`, 60).catch(() => null)));
  return (
    <div className="stack">
      <h1>Retro collections</h1>
      <p>Classic games we have a licence for. Each one names its rights holder.</p>
      {full.filter(Boolean).length === 0 ? <p className="notice" data-testid="retro-empty">No licensed retro games yet. We only add a classic game once we have a licence from whoever owns it.</p> : full.map((c) => c && (
        <section key={c.slug} className="stack" aria-labelledby={`retro-${c.slug}`}>
          <h2 id={`retro-${c.slug}`}>{c.title}</h2>
          {c.description && <p>{c.description}</p>}
          <GameGrid games={c.games} />
          <p className="small muted">Licensed from: {[...new Set(c.games.map((g) => g.licensedFrom).filter(Boolean))].join(', ')}</p>
        </section>
      ))}
    </div>
  );
}
