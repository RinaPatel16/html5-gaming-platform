import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SupportCentre } from './SupportCentre';

export const metadata: Metadata = { title: 'Support', description: 'Get help with Joyloop: report a bug, ask about your account or privacy, or send an idea.' };
export default function Page() {
  return (
    <div className="stack">
      <h1>Support</h1>
      <p className="muted">Tell us what went wrong or what you need. A person reads every request. Quick answers are in <a href="/help">Help &amp; FAQ</a>.</p>
      <Suspense fallback={<div className="skeleton" style={{ height: 320 }} />}><SupportCentre /></Suspense>
    </div>
  );
}
