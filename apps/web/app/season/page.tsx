import type { Metadata } from 'next';
import { SeasonHub } from './SeasonHub';

export const metadata: Metadata = { title: 'Season', description: 'The current season: free reward track, seasonal challenges and your season points.', alternates: { canonical: '/season' } };
export default function Page() { return <SeasonHub />; }
