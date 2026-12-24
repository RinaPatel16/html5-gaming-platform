import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Newsletter } from './Newsletter';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Newsletter', description: 'New games and guides from Joyloop, at most twice a month.', alternates: await alt('/newsletter') };
}
export default function Page() {
  return (
    <div className="stack" style={{ maxWidth: 560 }}>
      <h1>Newsletter</h1>
      <p className="muted">New games and new guides, at most twice a month. No ads, and we never share your address.</p>
      <Suspense fallback={<div className="skeleton" style={{ height: 200 }} />}><Newsletter /></Suspense>
    </div>
  );
}
