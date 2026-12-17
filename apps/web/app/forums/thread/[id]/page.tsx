import type { Metadata } from 'next';
import { ThreadView } from './ThreadView';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return { title: 'Forum thread', alternates: { canonical: `/forums/thread/${id}` } };
}
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ThreadView id={id} />;
}
