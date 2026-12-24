'use client';
/** Plays an unreleased developer build (DEV-005 preview, DEV-011 playtest keys): practice only, never ranked, no rewards. */
import { useEffect, useState } from 'react';
import { api, ensureUser } from '@/lib/client-api';
import { Player } from '@/components/Player';

interface P { buildId: string; slug: string; title: string; version: string; orientation: string; capabilities: string[]; entryUrl: string; gamesOrigin: string }
export function Preview({ buildId, playtestKey }: { buildId?: string; playtestKey?: string }) {
  const [p, setP] = useState<(P & { token: string }) | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    void (async () => {
      try {
        await ensureUser();
        let id = buildId, token = new URLSearchParams(location.search).get('t') ?? '';
        if (playtestKey) { const r = await api<{ buildId: string; token: string }>(`/playtest/${encodeURIComponent(playtestKey)}`, { method: 'POST' }); id = r.buildId; token = r.token; }
        const d = await api<P>(`/preview/${id}?t=${encodeURIComponent(token)}`);
        setP({ ...d, token });
      } catch (e) { setErr((e as Error).message); }
    })();
  }, [buildId, playtestKey]);
  return (
    <div className="stack">
      {err && <p className="error-text" role="alert">{err}</p>}
      {p && <>
        <h1>{p.title} <span className="badge">{playtestKey ? 'Playtest' : 'Preview'} · version {p.version}</span></h1>
        <p className="notice">This build is not released. Scores are not ranked and give no rewards.</p>
        <Player slug={p.slug} title={p.title} entryUrl={p.entryUrl} gamesOrigin={p.gamesOrigin} orientation={p.orientation} capabilities={p.capabilities} initialMode="practice" previewToken={p.token} />
      </>}
      {!p && !err && <p className="muted">Loading…</p>}
    </div>
  );
}
