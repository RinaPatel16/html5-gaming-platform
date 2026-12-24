import type { Metadata } from 'next';
import { PublisherPortal } from './PublisherPortal';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Publisher portal', description: 'Offer Joyloop games on your site or app: embeds, a partner API, webhooks and QR launch.', alternates: await alt('/publishers'), robots: { index: false } };
}
export default function Page() { return <PublisherPortal />; }
