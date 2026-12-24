import type { Metadata } from 'next';
import { Playlists } from './Playlists';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'My playlists', description: 'Make your own playlists of games, share them by link and remix other players\u2019 lists.', alternates: await alt('/playlists') };
}
export default function Page() { return <Playlists />; }
