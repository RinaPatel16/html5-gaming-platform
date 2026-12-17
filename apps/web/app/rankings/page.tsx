import type { Metadata } from 'next';
import { Rankings } from './Rankings';

export const metadata: Metadata = { title: 'Cross-game rankings', description: 'Rankings across every game, with published, versioned rules.', alternates: { canonical: '/rankings' } };
export default function Page() { return <Rankings />; }
