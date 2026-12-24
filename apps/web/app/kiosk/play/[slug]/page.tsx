import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getJson, NotFoundError } from '@/lib/server-api';
import type { GameDetail } from '@/lib/types';
import { BigPlay } from '@/components/BigScreen';

export const metadata: Metadata = { robots: { index: false } };
const KIOSK_IDLE_SECONDS = 180;

export default async function KioskPlay({ params }: { params: Promise<{ slug: string }> }) {
  const slug = (await params).slug;
  let g: GameDetail;
  try { g = await getJson<GameDetail>(`/games/${slug}`, 60); } catch (e) { if (e instanceof NotFoundError) notFound(); throw e; }
  return <BigPlay back="/kiosk" idleSeconds={KIOSK_IDLE_SECONDS} game={{ slug: g.slug, title: g.title, entryUrl: g.entryUrl, gamesOrigin: g.gamesOrigin, orientation: g.orientation, capabilities: g.capabilities }} />;
}
