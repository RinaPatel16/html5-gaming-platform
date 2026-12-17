'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, ensureUser, getMe } from '@/lib/client-api';

/** Start or join a live two-player room (SOC-002, SOC-003). */
export function RoomLauncher({ slug, title }: { slug: string; title: string }) {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [who, setWho] = useState<'guest' | 'player' | 'child'>('guest');
  useEffect(() => { getMe().then((u) => setWho(u?.managed ? 'child' : u?.kind === 'player' ? 'player' : 'guest')); }, []);
  async function go(fn: () => Promise<string>) {
    setBusy(true); setErr(null);
    try { await ensureUser(); router.push(`/room/${await fn()}`); } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return (
    <section className="card stack" aria-labelledby="rl-h">
      <h2 id="rl-h">Play {title} with someone</h2>
      <p className="small muted">Live, turn by turn. No chat: you only play. Anyone with the room code can watch.{who === 'child' ? ' Your rooms are for your family.' : ''}</p>
      <div className="row">
        <button className="btn small" disabled={busy} onClick={() => void go(async () => (await api<{ code: string }>('/rooms', { method: 'POST', body: { game: slug } })).code)}>Create a room</button>
        {who === 'player' && <button className="btn ghost small" disabled={busy} onClick={() => void go(async () => (await api<{ code: string }>('/rooms', { method: 'POST', body: { game: slug, family: true } })).code)}>Family room</button>}
        {who !== 'child' && <button className="btn secondary small" disabled={busy} onClick={() => void go(async () => (await api<{ code: string }>('/rooms/quick', { method: 'POST', body: { game: slug } })).code)}>Quick match</button>}
      </div>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void go(async () => code.trim().toUpperCase()); }}>
        <label htmlFor="rl-code" className="small">Room code</label>
        <input id="rl-code" value={code} onChange={(e) => setCode(e.target.value)} pattern="[A-Za-z2-9]{6}" maxLength={6} required style={{ width: '8em', textTransform: 'uppercase' }} />
        <button className="btn ghost small" disabled={busy}>Join</button>
      </form>
      {err && <p className="error-text" role="alert">{err}</p>}
    </section>
  );
}
