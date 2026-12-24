import type { Metadata } from 'next';
import { Replays } from './Replays';

export const metadata: Metadata = { title: 'Replay studio', robots: { index: false } };
export default function Page() { return <Replays />; }
