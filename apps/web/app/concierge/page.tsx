import type { Metadata } from 'next';
import { Concierge } from './Concierge';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Play Concierge', description: 'Say what you feel like playing and get games from the Joyloop catalogue, with the reason for each.', alternates: await alt('/concierge') };
}
export default function Page() { return <Concierge />; }
