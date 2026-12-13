'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

/** Header bell with unread count (DIS-004). Refreshes after a game, when the inbox changes, and every minute. */
export function NotificationBell() {
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () => api<{ unread: number }>('/me/notifications').then((r) => { if (alive) setUnread(r.unread); }).catch(() => undefined);
    load();
    const t = setInterval(load, 60_000);
    const later = () => setTimeout(load, 500);
    window.addEventListener('h5:score', later);
    window.addEventListener('h5:notifications', load);
    window.addEventListener('h5:auth', load);
    return () => { alive = false; clearInterval(t); window.removeEventListener('h5:score', later); window.removeEventListener('h5:notifications', load); window.removeEventListener('h5:auth', load); };
  }, []);
  return (
    <Link className="btn ghost small bell" href="/notifications" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} data-testid="bell">
      <span aria-hidden>🔔</span>{unread > 0 && <span className="bell-count" aria-hidden>{unread > 99 ? '99+' : unread}</span>}
    </Link>
  );
}
