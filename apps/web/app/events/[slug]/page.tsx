import type { Metadata } from 'next';
import { EventDetail } from './EventDetail';
import { alt } from '@/lib/locale-server';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return { title: 'Event', alternates: await alt(`/events/${slug}`) };
}
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <EventDetail slug={slug} />;
}
