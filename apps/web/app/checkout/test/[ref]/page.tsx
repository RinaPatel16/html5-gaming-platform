import type { Metadata } from 'next';
import { TestCheckout } from './TestCheckout';

export const metadata: Metadata = { title: 'Test checkout', robots: { index: false } };
export default async function Page({ params }: { params: Promise<{ ref: string }> }) { return <TestCheckout reference={(await params).ref} />; }
