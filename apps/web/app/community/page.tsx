import type { Metadata } from 'next';
import { CommunityHub } from './CommunityHub';

export const metadata: Metadata = { title: 'Polls and ideas', description: 'Vote in community polls and on ideas for Joyloop.', alternates: { canonical: '/community' } };
export default function Page() { return <CommunityHub />; }
