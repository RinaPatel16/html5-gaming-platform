'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getMe } from '@/lib/client-api';
import type { User } from '@/lib/types';
import { PrefsMenu } from './PrefsMenu';
import { NotificationBell } from './NotificationBell';
import { useHref, useT } from './LocaleProvider';

export function HeaderActions() {
  const [me, setMe] = useState<User | null | undefined>(undefined);
  const t = useT(); const h = useHref();
  useEffect(() => {
    const load = () => getMe().then(setMe);
    load();
    window.addEventListener('h5:auth', load);
    return () => window.removeEventListener('h5:auth', load);
  }, []);
  return (
    <div className="header-actions">
      <PrefsMenu />
      {me && <NotificationBell />}
      {me?.kind === 'player' ? (
        <Link className="btn secondary small" href={h('/profile')}>{me.displayName ?? me.username}</Link>
      ) : (
        <Link className="btn small" href={h('/login')}>{t('signIn')}</Link>
      )}
    </div>
  );
}
