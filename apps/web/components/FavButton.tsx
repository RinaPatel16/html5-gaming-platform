'use client';
import { track } from '@/lib/analytics';
import { useEffect, useState } from 'react';
import { api, ensureUser, getMe } from '@/lib/client-api';

let favCache: Promise<Set<string>> | null = null;
function loadFavs(): Promise<Set<string>> {
  favCache ??= getMe().then((me) => (me ? api<{ items: { slug: string }[] }>('/me/favourites').then((r) => new Set(r.items.map((g) => g.slug))) : new Set<string>())).catch(() => new Set<string>());
  return favCache;
}

export function FavButton({ slug, title, inline = false }: { slug: string; title: string; inline?: boolean }) {
  const [fav, setFav] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { loadFavs().then((s) => setFav(s.has(slug))); }, [slug]);
  async function toggle(e: React.MouseEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await ensureUser();
      await api(`/me/favourites/${slug}`, { method: fav ? 'DELETE' : 'PUT' });
      const s = await loadFavs();
      if (fav) s.delete(slug); else s.add(slug);
      setFav(!fav);
      track('favourite', { game: slug, on: !fav });
    } finally { setBusy(false); }
  }
  const label = fav ? `Remove ${title} from favourites` : `Add ${title} to favourites`;
  return (
    <button className={inline ? 'btn secondary' : 'fav-btn'} onClick={toggle} disabled={busy} aria-pressed={fav} aria-label={inline ? undefined : label} title={label}>
      {fav ? '♥' : '♡'}{inline && (fav ? ' Favourited' : ' Favourite')}
    </button>
  );
}
