import type { Metadata } from 'next';
import { Premium } from './Premium';

export const metadata: Metadata = { title: 'Premium', description: 'Premium: no ads, more save slots, premium cosmetics, detailed stats and Premium games. Cancel any time.', alternates: { canonical: '/premium' } };
export default function Page() { return <Premium />; }
