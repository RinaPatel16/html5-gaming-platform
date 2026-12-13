'use client';
import { useEffect, useState } from 'react';
import { GAMES_ORIGIN } from '@/lib/config';

export interface VaultGame { slug: string; title: string; savedAt: string }
export const readVault = (): VaultGame[] => { try { return JSON.parse(localStorage.getItem('h5vault') ?? '[]'); } catch { return []; } };
const writeVault = (v: VaultGame[]) => localStorage.setItem('h5vault', JSON.stringify(v));

/** Offline Game Vault list (PRF-005). Offline play is practice: scores are kept on this device and never submitted. */
export function OfflineVault() {
  const [games, setGames] = useState<VaultGame[] | null>(null);
  useEffect(() => { setGames(readVault()); }, []);
  if (!games) return null;
  return (
    <section className="card" aria-labelledby="vault-h">
      <h2 id="vault-h">Offline Game Vault</h2>
      {games.length === 0 ? <p className="muted">No games saved yet. Open a game page and choose “Save for offline”.</p> : (
        <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0, gap: 8 }}>
          {games.map((g) => (
            <li key={g.slug} className="row" style={{ justifyContent: 'space-between' }}>
              <a className="btn secondary" href={`${GAMES_ORIGIN}/${g.slug}/index.html`}>▶ Play {g.title} offline</a>
              <button className="btn ghost small" onClick={() => { const v = readVault().filter((x) => x.slug !== g.slug); writeVault(v); setGames(v); }} aria-label={`Remove ${g.title} from the vault`}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      <p className="small muted">Offline games run as practice. Leaderboards, rewards and cloud saves need a connection.</p>
    </section>
  );
}

/** Game page button: hands over to the games origin to store the game, then comes back here. */
export function SaveOffline({ slug, title }: { slug: string; title: string }) {
  const [saved, setSaved] = useState(false);
  const [href, setHref] = useState<string | null>(null);
  useEffect(() => {
    setHref(`${GAMES_ORIGIN}/vault.html?add=${encodeURIComponent(slug)}&return=${encodeURIComponent(`${location.origin}/game/${slug}?vault=saved`)}`);
    const params = new URLSearchParams(location.search);
    if (params.get('vault') === 'saved' && !readVault().some((g) => g.slug === slug)) writeVault([...readVault(), { slug, title, savedAt: new Date().toISOString() }]);
    setSaved(readVault().some((g) => g.slug === slug));
  }, [slug, title]);
  if (saved) return <p className="small muted" role="status">✓ Saved for offline play. <a href="/offline">Open the vault</a></p>;
  if (!href) return null;
  return <a className="btn ghost small" href={href}>Save for offline</a>;
}
