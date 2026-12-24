'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, getMe } from '@/lib/client-api';
import { STATUS_TEXT, type MyCreation } from './creations';

export function MyCreations() {
  const [items, setItems] = useState<MyCreation[] | null>(null);
  const [signedIn, setSignedIn] = useState(true);
  const load = async () => { const me = await getMe(); if (!me || me.kind !== 'player') { setSignedIn(false); return; } setItems((await api<{ items: MyCreation[] }>('/me/creations')).items); };
  useEffect(() => { void load().catch(() => setItems([])); }, []);
  if (!signedIn) return <p className="notice">Create a free account to save your creations.</p>;
  if (!items) return null;
  return (
    <section aria-labelledby="my-c">
      <h2 id="my-c">Your creations</h2>
      {items.length === 0 ? <p className="muted">Nothing yet.</p> : (
        <table className="table"><thead><tr><th>Name</th><th>Kind</th><th>Who can play</th><th>Plays</th><th /></tr></thead>
          <tbody>{items.map((c) => (
            <tr key={c.id}><td><Link href={`/creations/${c.id}`}>{c.title}</Link></td><td>{c.kind === 'level' ? 'Level' : 'Mini game'}</td>
              <td>{STATUS_TEXT[c.status]}{c.decision_reason && c.status !== 'approved' ? <div className="small muted">{c.decision_reason}</div> : null}</td><td>{c.plays}</td>
              <td className="row">{c.status !== 'hidden' && <Link className="btn ghost small" href={`/create/${c.kind}?id=${c.id}`}>Edit</Link>}
                <button className="btn ghost small" onClick={async () => { if (confirm(`Delete "${c.title}"?`)) { await api(`/creations/${c.id}`, { method: 'DELETE' }); void load(); } }}>Delete</button></td></tr>))}</tbody></table>
      )}
    </section>
  );
}
