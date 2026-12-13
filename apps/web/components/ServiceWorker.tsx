'use client';
import { useEffect } from 'react';

/** Registers the offline shell (PRF-005). Skipped in development so hot reload is not cached. */
export function ServiceWorker() {
  useEffect(() => {
    if (!('serviceWorker' in navigator) || process.env.NODE_ENV === 'development') return;
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }, []);
  return null;
}
