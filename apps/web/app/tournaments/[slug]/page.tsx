import type { Metadata } from 'next';
import { TournamentView } from './TournamentView';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return { title: 'Tournament', alternates: { canonical: `/tournaments/${slug}` } };
}
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <TournamentView slug={slug} />;
}
