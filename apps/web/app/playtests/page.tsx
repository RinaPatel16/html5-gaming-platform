import type { Metadata } from 'next';
import { Playtests } from './Playtests';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Try new games', description: 'Help developers by trying games before they are released.', alternates: await alt('/playtests'), robots: { index: false } };
}
export default function Page() { return <Playtests />; }
