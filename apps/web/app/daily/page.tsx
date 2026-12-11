import type { Metadata } from 'next';
import { DailyHub } from './DailyHub';

export const metadata: Metadata = { title: 'Daily challenges', description: 'One ranked attempt per game per day. Everyone gets the same puzzle. Replay past days as practice.', alternates: { canonical: '/daily' } };
export default function Page() { return <DailyHub />; }
