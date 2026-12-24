import type { Metadata } from 'next';
import { ThreadView } from './ThreadView';
import { alt } from '@/lib/locale-server';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return { title: 'Forum thread', alternates: await alt(`/forums/thread/${id}`) };
}
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ThreadView id={id} />;
}
