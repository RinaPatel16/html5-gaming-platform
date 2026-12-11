import type { Metadata } from 'next';
import { AZ } from './AZ';

export const metadata: Metadata = { title: 'Games A–Z', description: 'Every game, alphabetically.', alternates: { canonical: '/a-z' } };
export default async function Page() { return <AZ />; }
