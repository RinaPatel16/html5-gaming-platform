import { redirect } from 'next/navigation';
import { getJson } from '@/lib/server-api';
import type { GameCard } from '@/lib/types';

export const dynamic = 'force-dynamic';

/** Surprise me: free random pick from the published catalogue (no paid randomized rewards). */
export default async function Surprise() {
  const { items } = await getJson<{ items: GameCard[] }>('/games?limit=100', 60);
  const pick = items[Math.floor(Math.random() * items.length)];
  redirect(pick ? `/game/${pick.slug}` : '/games');
}
