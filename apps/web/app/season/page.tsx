import type { Metadata } from 'next';
import { SeasonHub } from './SeasonHub';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Season', description: 'The current season: free reward track, seasonal challenges and your season points.', alternates: await alt('/season') };
}
export default function Page() { return <SeasonHub />; }
