import type { Metadata } from 'next';
import { Premium } from './Premium';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Premium', description: 'Premium: no ads, more save slots, premium cosmetics, detailed stats and Premium games. Cancel any time.', alternates: await alt('/premium') };
}
export default function Page() { return <Premium />; }
