import type { Metadata } from 'next';
import { ReplayView } from './ReplayView';

export const metadata: Metadata = { title: 'Replay', robots: { index: false } };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <ReplayView id={(await params).id} />; }
