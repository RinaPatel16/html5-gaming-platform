import type { Metadata } from 'next';
import { AZ } from './AZ';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Games A–Z', description: 'Every game, alphabetically.', alternates: await alt('/a-z') };
}
export default async function Page() { return <AZ />; }
