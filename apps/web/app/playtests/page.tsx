import type { Metadata } from 'next';
import { Playtests } from './Playtests';

export const metadata: Metadata = { title: 'Try new games', description: 'Help developers by trying games before they are released.', alternates: { canonical: '/playtests' }, robots: { index: false } };
export default function Page() { return <Playtests />; }
