import type { Metadata } from 'next';
import { CommunityHub } from '../CommunityHub';

export const metadata: Metadata = { title: 'Feature ideas', alternates: { canonical: '/community' } };
export default function Page() { return <CommunityHub />; }
