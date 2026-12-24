import type { Metadata } from 'next';
import { GameBrowser, type Search } from '@/components/GameBrowser';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'All games', description: 'Browse every game. Filter by time, mood, device, controls and accessibility.', alternates: await alt('/games') };
}

export default async function GamesPage({ searchParams }: { searchParams: Promise<Search> }) {
  return (
    <>
      <h1>All games</h1>
      <GameBrowser searchParams={await searchParams} basePath="/games" />
    </>
  );
}
