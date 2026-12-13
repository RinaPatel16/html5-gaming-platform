import type { Metadata } from 'next';
import { OfflineVault } from '@/components/OfflineVault';

export const metadata: Metadata = { title: 'You are offline', robots: { index: false } };

/** Shown by the service worker when a page is not available offline (PRF-005). */
export default function OfflinePage() {
  return (
    <div className="stack">
      <h1>You&apos;re offline</h1>
      <p>We can&apos;t reach Joyloop right now. Pages you visited recently still open, and games in your Offline Game Vault can be played without a connection.</p>
      <OfflineVault />
    </div>
  );
}
