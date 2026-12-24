import type { Metadata } from 'next';
import { Rankings } from './Rankings';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Cross-game rankings', description: 'Rankings across every game, with published, versioned rules.', alternates: await alt('/rankings') };
}
export default function Page() { return <Rankings />; }
