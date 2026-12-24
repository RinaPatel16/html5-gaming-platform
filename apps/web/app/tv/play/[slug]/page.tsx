import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getJson, NotFoundError } from '@/lib/server-api';
import type { GameDetail } from '@/lib/types';
import { BigPlay } from '@/components/BigScreen';

export const metadata: Metadata = { robots: { index: false } };

export default async function TvPlay({ params }: { params: Promise<{ slug: string }> }) {
  const slug = (await params).slug;
  let g: GameDetail;
  try { g = await getJson<GameDetail>(`/games/${slug}`, 60); } catch (e) { if (e instanceof NotFoundError) notFound(); throw e; }
  return <BigPlay back="/tv" game={{ slug: g.slug, title: g.title, entryUrl: g.entryUrl, gamesOrigin: g.gamesOrigin, orientation: g.orientation, capabilities: g.capabilities }} />;
}
