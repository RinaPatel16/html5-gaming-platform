import type { Metadata } from 'next';
import { QuestsHub } from './QuestsHub';

export const metadata: Metadata = { title: 'Quests and events', description: 'Daily, weekly and monthly quests, your play streak, and this week\'s and this month\'s challenge.', alternates: { canonical: '/quests' } };
export default function Page() { return <QuestsHub />; }
