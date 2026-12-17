import type { Metadata } from 'next';
import { ForumCategory } from './ForumCategory';

export async function generateMetadata({ params }: { params: Promise<{ category: string }> }): Promise<Metadata> {
  const { category } = await params;
  return { title: 'Forum', alternates: { canonical: `/forums/${category}` } };
}
export default async function Page({ params }: { params: Promise<{ category: string }> }) {
  const { category } = await params;
  return <ForumCategory slug={category} />;
}
