import type { Metadata } from 'next';
import { getJson } from '@/lib/server-api';
import type { GameCard } from '@/lib/types';
import { SwipeFeed } from './SwipeFeed';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Swipe to play', description: 'Flick through games one screen at a time and play any of them right there.', alternates: await alt('/swipe') };
}
export default async function Page() {
  let games: GameCard[] = [];
  try { games = (await getJson<{ items: GameCard[] }>('/games?sort=popular&limit=20', 60)).items; } catch { games = []; }
  return <SwipeFeed games={games} />;
}
