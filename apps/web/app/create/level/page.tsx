import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LevelEditor } from './LevelEditor';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Level editor', description: 'Design your own Prism Breaker level.', alternates: await alt('/create/level') };
}
export default function Page() { return <Suspense><LevelEditor /></Suspense>; }
