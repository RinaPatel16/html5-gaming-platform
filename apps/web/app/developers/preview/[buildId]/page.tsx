import type { Metadata } from 'next';
import { Preview } from '../../Preview';

export const metadata: Metadata = { title: 'Build preview', robots: { index: false, follow: false } };
export default async function Page({ params }: { params: Promise<{ buildId: string }> }) { return <Preview buildId={(await params).buildId} />; }
