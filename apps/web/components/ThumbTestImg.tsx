'use client';
/**
 * Thumbnail test (DEV-019): each browser always sees the same picture (A or B), and reports one view per visit and
 * clicks. No personal data is sent: only the test, the picture and the event.
 */
import { useEffect, useState } from 'react';
import { API_URL } from '@/lib/config';

const send = (test: string, variant: 'a' | 'b', event: 'view' | 'click') =>
  void fetch(`${API_URL}/api/v1/telemetry/thumb`, { method: 'POST', credentials: 'omit', keepalive: true, headers: { 'content-type': 'application/json', 'x-h5-client': 'web' }, body: JSON.stringify({ test, variant, event }) }).catch(() => undefined);

export function ThumbTestImg({ test, urlA, priority }: { test: { id: string; urlB: string }; urlA: string; priority: boolean }) {
  const [variant, setVariant] = useState<'a' | 'b' | null>(null);
  useEffect(() => {
    let v: 'a' | 'b' = 'a';
    try {
      const k = `h5-thumb-${test.id}`;
      v = (localStorage.getItem(k) as 'a' | 'b' | null) ?? (Math.random() < 0.5 ? 'a' : 'b');
      localStorage.setItem(k, v);
      if (!sessionStorage.getItem(`${k}-seen`)) { sessionStorage.setItem(`${k}-seen`, '1'); send(test.id, v, 'view'); }
    } catch { /* storage blocked: show A and send nothing */ }
    setVariant(v);
  }, [test.id]);
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="thumb" src={variant === 'b' ? test.urlB : urlA} alt="" width={400} height={300} loading={priority ? 'eager' : 'lazy'} decoding="async" onClick={() => variant && send(test.id, variant, 'click')} />;
}
