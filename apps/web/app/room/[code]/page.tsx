import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getJson, NotFoundError } from '@/lib/server-api';
import type { GameDetail } from '@/lib/types';
import { RoomPlayer } from './RoomPlayer';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Live room', robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toUpperCase();
  if (!/^[A-Z2-9]{6}$/.test(code)) notFound();
  // Rooms are personal to the viewer, so the room itself is loaded in the browser; the game details are public.
  // Stack Four is preloaded; other games (developer relay rooms, DEV-010) are looked up once the room says which game it is.
  let g: GameDetail;
  try { g = await getJson<GameDetail>('/games/stack-four', 60); } catch (e) { if (e instanceof NotFoundError) notFound(); throw e; }
  return <RoomPlayer code={code} games={{ 'stack-four': { title: g.title, entryUrl: g.entryUrl, gamesOrigin: g.gamesOrigin, relay: false } }} />;
}
