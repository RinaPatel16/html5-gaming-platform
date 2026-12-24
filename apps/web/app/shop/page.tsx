import type { Metadata } from 'next';
import { Shop } from './Shop';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Shop', description: 'Profile frames, titles and streak shields for coins you earn by playing. Nothing random, no cash value.', alternates: await alt('/shop') };
}
export default function Page() { return <Shop />; }
