'use client';
import { useEffect, useState } from 'react';
import { api, getMe } from '@/lib/client-api';

/** Send this challenge to friends (SOC-005). Only the challenge is sent: there is no message text. */
export function SendToFriends({ code }: { code: string }) {
  const [friends, setFriends] = useState<{ id: string; name: string }[] | null>(null);
  const [sent, setSent] = useState<string[]>([]);
  useEffect(() => { getMe().then((u) => { if (u?.kind === 'player') api<{ friends: { id: string; name: string }[] }>('/me/friends').then((d) => setFriends(d.friends)).catch(() => setFriends(null)); }); }, []);
  if (!friends?.length) return null;
  return (
    <section className="card" id="send" aria-labelledby="stf-h">
      <h2 id="stf-h">Send to friends</h2>
      <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {friends.map((f) => <li key={f.id}>{f.name} {sent.includes(f.id) ? <span className="small">✓ sent</span> : <button className="btn ghost small" onClick={() => api(`/friends/${f.id}/challenges`, { method: 'POST', body: { code } }).then(() => setSent((s) => [...s, f.id])).catch(() => undefined)}>Send to {f.name}</button>}</li>)}
      </ul>
    </section>
  );
}
