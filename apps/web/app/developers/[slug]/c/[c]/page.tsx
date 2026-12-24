import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { GameGrid } from '@/components/GameCard';
import { getJson, NotFoundError } from '@/lib/server-api';
import type { GameCard } from '@/lib/types';
import { alt } from '@/lib/locale-server';

interface Col { slug: string; title: string; description: string; by: { slug: string; displayName: string }; games: GameCard[] }
async function load(slug: string, c: string) { try { return await getJson<Col>(`/developers/${encodeURIComponent(slug)}/collections/${encodeURIComponent(c)}`, 60); } catch (e) { if (e instanceof NotFoundError) notFound(); throw e; } }
export async function generateMetadata({ params }: { params: Promise<{ slug: string; c: string }> }): Promise<Metadata> {
  const { slug, c } = await params;
  const col = await load(slug, c);
  return { title: `${col.title} by ${col.by.displayName}`, description: col.description || `Games picked by ${col.by.displayName}.`, alternates: await alt(`/developers/${slug}/c/${c}`) };
}
/** A developer's own collection of games (DIS-029). */
export default async function Page({ params }: { params: Promise<{ slug: string; c: string }> }) {
  const { slug, c } = await params;
  const col = await load(slug, c);
  return (
    <div className="stack">
      <h1>{col.title}</h1>
      <p className="muted">Picked by <Link href={`/developers/${col.by.slug}`}>{col.by.displayName}</Link>{col.description ? `. ${col.description}` : ''}</p>
      <GameGrid games={col.games} />
    </div>
  );
}
