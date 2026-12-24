import type { Metadata } from 'next';
import { CommunityReview } from './CommunityReview';

export const metadata: Metadata = { title: 'Community review', robots: { index: false } };
export default function Page() { return <CommunityReview />; }
