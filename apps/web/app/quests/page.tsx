import type { Metadata } from 'next';
import { QuestsHub } from './QuestsHub';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Quests and events', description: 'Daily, weekly and monthly quests, your play streak, and this week\'s and this month\'s challenge.', alternates: await alt('/quests') };
}
export default function Page() { return <QuestsHub />; }
