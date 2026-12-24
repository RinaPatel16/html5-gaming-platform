import type { Metadata } from 'next';
import { Upcoming } from './Upcoming';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Coming soon', description: 'New Joyloop originals on the way. Add them to your wishlist and we will tell you on launch day.', alternates: await alt('/upcoming') };
}
export default function Page() { return <Upcoming />; }
