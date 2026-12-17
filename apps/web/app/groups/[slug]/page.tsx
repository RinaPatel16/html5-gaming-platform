import type { Metadata } from 'next';
import { GroupView } from './GroupView';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return { title: 'Team or club', alternates: { canonical: `/groups/${slug}` }, robots: { index: false } };
}
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <GroupView slug={slug} />;
}
