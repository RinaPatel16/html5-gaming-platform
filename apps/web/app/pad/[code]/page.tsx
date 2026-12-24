import type { Metadata } from 'next';
import { PhonePad } from './PhonePad';

export const metadata: Metadata = { title: 'Phone controller', robots: { index: false } };
export default async function Page({ params }: { params: Promise<{ code: string }> }) { return <PhonePad code={(await params).code.toUpperCase()} />; }
