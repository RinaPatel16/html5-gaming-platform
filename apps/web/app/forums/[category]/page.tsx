import type { Metadata } from 'next';
import { ForumCategory } from './ForumCategory';
import { alt } from '@/lib/locale-server';

export async function generateMetadata({ params }: { params: Promise<{ category: string }> }): Promise<Metadata> {
  const { category } = await params;
  return { title: 'Forum', alternates: await alt(`/forums/${category}`) };
}
export default async function Page({ params, searchParams }: { params: Promise<{ category: string }>; searchParams: Promise<{ game?: string }> }) {
  const { category } = await params;
  const { game } = await searchParams;
  return <ForumCategory slug={category} game={typeof game === 'string' && /^[a-z0-9-]{2,60}$/.test(game) ? game : undefined} />;
}
