'use client';
import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { api } from '@/lib/client-api';
import { API_URL } from '@/lib/config';

/** Shows the buy box, or what an owner can do: play the game or download the asset pack. */
export function OwnedBox({ id, kind, gameSlug, children }: { id: string; kind: string; gameSlug: string | null; children: ReactNode }) {
  const [owned, setOwned] = useState<boolean | null>(null);
  useEffect(() => { void api<{ owned: boolean }>(`/store/products/${id}`).then((r) => setOwned(r.owned)).catch(() => setOwned(false)); }, [id]);
  if (owned === null) return null;
  if (!owned) return <>{children}</>;
  const download = async () => {
    const res = await fetch(`${API_URL}/api/v1/store/products/${id}/download`, { credentials: 'include', headers: { 'x-h5-client': 'web' } });
    if (!res.ok) return;
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a'); a.href = url; a.download = 'assets.zip'; a.click(); URL.revokeObjectURL(url);
  };
  return <p className="notice" role="status">You own this. {kind === 'game' && gameSlug ? <Link href={`/game/${gameSlug}`}>Play it</Link> : <button className="btn small" onClick={() => void download()}>Download</button>}</p>;
}
