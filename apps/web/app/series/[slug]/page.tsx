import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getJson, NotFoundError } from '@/lib/server-api';
import type { GameCard } from '@/lib/types';
import { GameGrid } from '@/components/GameCard';
import { alt } from '@/lib/locale-server';

export const revalidate = 60;
interface Series { slug: string; title: string; description: string; games: GameCard[] }
async function load(slug: string): Promise<Series | null> {
  try { return await getJson<Series>(`/series/${encodeURIComponent(slug)}`, 60); } catch (e) { if (e instanceof NotFoundError) return null; throw e; }
}
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const s = await load((await params).slug);
  return s ? { title: `${s.title} series`, description: s.description, alternates: await alt(`/series/${s.slug}`) } : { title: 'Series not found' };
}
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const s = await load((await params).slug);
  if (!s) notFound();
  return (
    <>
      <h1>{s.title}</h1>
      <p className="muted">{s.description}</p>
      <GameGrid games={s.games} />
    </>
  );
}
