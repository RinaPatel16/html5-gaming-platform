import type { Metadata } from 'next';
import { DailyHub } from './DailyHub';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Daily challenges', description: 'One ranked attempt per game per day. Everyone gets the same puzzle. Replay past days as practice.', alternates: await alt('/daily') };
}
export default function Page() { return <DailyHub />; }
