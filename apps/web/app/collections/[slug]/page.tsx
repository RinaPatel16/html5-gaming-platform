import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getJson, NotFoundError } from '@/lib/server-api';
import type { Collection } from '@/lib/types';
import { GameGrid } from '@/components/GameCard';
import { alt } from '@/lib/locale-server';

export const revalidate = 60;
async function load(slug: string): Promise<Collection | null> {
  try { return await getJson<Collection>(`/collections/${encodeURIComponent(slug)}`, 60); } catch (e) { if (e instanceof NotFoundError) return null; throw e; }
}
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const c = await load((await params).slug);
  return c ? { title: c.title, description: c.description, alternates: await alt(`/collections/${c.slug}`) } : { title: 'Collection not found' };
}
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const c = await load((await params).slug);
  if (!c) notFound();
  return (
    <>
      <h1>{c.title}</h1>
      <p className="muted">{c.description}</p>
      <GameGrid games={c.games} empty="This collection is empty right now." />
    </>
  );
}
