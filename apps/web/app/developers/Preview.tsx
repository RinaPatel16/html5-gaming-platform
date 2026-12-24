'use client';
/** Plays an unreleased developer build (DEV-005 preview, DEV-011 playtest keys): practice only, never ranked, no rewards. */
import { useEffect, useState } from 'react';
import { api, ensureUser } from '@/lib/client-api';
import { Player } from '@/components/Player';

interface P { buildId: string; slug: string; title: string; version: string; orientation: string; capabilities: string[]; entryUrl: string; gamesOrigin: string }
export function Preview({ buildId, playtestKey }: { buildId?: string; playtestKey?: string }) {
  const [p, setP] = useState<(P & { token: string }) | null>(null);
  const [err, setErr] = useState('');
  const [rated, setRated] = useState<string | null>(null);
  // Audience test (DEV-018): opened, loaded or failed, and the tester's thumbs up or down.
  const isTest = typeof window !== 'undefined' && new URLSearchParams(location.search).get('test') === '1';
  const event = (stage: string) => p && isTest ? api(`/playtests/${p.buildId}/event`, { method: 'POST', body: { stage } }).catch(() => undefined) : undefined;
  useEffect(() => {
    void (async () => {
      try {
        await ensureUser();
        let id = buildId, token = new URLSearchParams(location.search).get('t') ?? '';
        if (playtestKey) { const r = await api<{ buildId: string; token: string }>(`/playtest/${encodeURIComponent(playtestKey)}`, { method: 'POST' }); id = r.buildId; token = r.token; }
        const d = await api<P>(`/preview/${id}?t=${encodeURIComponent(token)}`);
        setP({ ...d, token });
        if (new URLSearchParams(location.search).get('test') === '1') void api(`/playtests/${d.buildId}/event`, { method: 'POST', body: { stage: 'opened' } }).catch(() => undefined);
      } catch (e) { setErr((e as Error).message); }
    })();
  }, [buildId, playtestKey]);
  return (
    <div className="stack">
      {err && <p className="error-text" role="alert">{err}</p>}
      {p && <>
        <h1>{p.title} <span className="badge">{playtestKey ? 'Playtest' : 'Preview'} · version {p.version}</span></h1>
        <p className="notice">This build is not released. Scores are not ranked and give no rewards.</p>
        <Player slug={p.slug} title={p.title} entryUrl={p.entryUrl} gamesOrigin={p.gamesOrigin} orientation={p.orientation} capabilities={p.capabilities} initialMode="practice" previewToken={p.token} onLoadResult={(ok) => void event(ok ? 'loaded' : 'failed')} />
        {isTest && (rated ? <p className="notice" role="status">{rated}</p> : (
          <div className="row" role="group" aria-label="Did you like it?">
            <span>Did you like it?</span>
            <button className="btn small" onClick={async () => { await event('liked'); setRated('Thanks for testing!'); }}>👍 Yes</button>
            <button className="btn ghost small" onClick={async () => { await event('disliked'); setRated('Thanks for testing!'); }}>👎 Not really</button>
          </div>
        ))}
      </>}
      {!p && !err && <p className="muted">Loading…</p>}
    </div>
  );
}
