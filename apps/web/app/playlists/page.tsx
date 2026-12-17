import type { Metadata } from 'next';
import { Playlists } from './Playlists';

export const metadata: Metadata = { title: 'My playlists', description: 'Make your own playlists of games, share them by link and remix other players\u2019 lists.', alternates: { canonical: '/playlists' } };
export default function Page() { return <Playlists />; }
