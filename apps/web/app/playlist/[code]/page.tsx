import type { Metadata } from 'next';
import { PlaylistView } from './PlaylistView';

export const metadata: Metadata = { title: 'Playlist', robots: { index: false } };
export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <PlaylistView code={code} />;
}
