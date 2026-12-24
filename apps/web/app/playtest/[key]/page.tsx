import type { Metadata } from 'next';
import { Preview } from '../../developers/Preview';

export const metadata: Metadata = { title: 'Playtest', robots: { index: false, follow: false } };
export default async function Page({ params }: { params: Promise<{ key: string }> }) { return <Preview playtestKey={(await params).key} />; }
