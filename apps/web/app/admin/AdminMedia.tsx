'use client';
import { useCallback, useEffect, useState } from 'react';
import { API_URL } from '@/lib/config';
import { api } from '@/lib/client-api';

interface Item { id: string; kind: 'image' | 'video'; mime: string; caption: string; credit: string; status: string; url: string; author?: string; game?: { slug: string; title: string }; reports: number; bytes: number; createdAt: string }

/** Screenshot and clip moderation (SOC-016, SOC-017): every share is checked before it is public; reports bring it back. */
export function AdminMedia() {
  const [items, setItems] = useState<Item[]>([]);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => setItems((await api<{ items: Item[] }>('/admin/media')).items), []);
  useEffect(() => { void load(); }, [load]);
  const act = async (i: Item, action: 'approve' | 'reject' | 'remove') => {
    if (reason.trim().length < 2) { setMsg({ ok: false, text: 'Write a reason first. It goes in the audit log.' }); return; }
    try { await api(`/admin/media/${i.id}`, { method: 'POST', body: { action, reason, note } }); setMsg({ ok: true, text: `${action === 'approve' ? 'Approved' : action === 'reject' ? 'Rejected' : 'Removed'}.` }); await load(); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  };
  return (
    <section className="card" aria-labelledby="am-h">
      <h2 id="am-h">Screenshots and clips ({items.length} waiting)</h2>
      <div className="field"><label htmlFor="am-reason">Reason (audit log)</label><input id="am-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      <div className="field"><label htmlFor="am-note">Note to the player (optional)</label><input id="am-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></div>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      {items.length === 0 ? <p className="muted small">Nothing waiting.</p> : (
        <ul className="grid-cards">{items.map((i) => (
          <li key={i.id} className="card">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {i.kind === 'image' ? <img src={`${API_URL}${i.url}`} alt={i.caption || 'Shared screenshot'} style={{ width: '100%' }} /> : <video src={`${API_URL}${i.url}`} controls preload="none" style={{ width: '100%' }} aria-label={i.caption || 'Shared clip'} />}
            <p className="small"><b>{i.game?.title}</b> · by {i.author} · {Math.round(i.bytes / 1024)} KB · {i.status}{i.reports > 0 && ` · ${i.reports} reports`}</p>
            {i.caption && <p className="small">{i.caption}</p>}
            <div className="row">
              <button className="btn small" onClick={() => void act(i, 'approve')}>Approve</button>
              <button className="btn ghost small" onClick={() => void act(i, 'reject')}>Reject</button>
              <button className="btn ghost small" onClick={() => void act(i, 'remove')}>Remove</button>
            </div>
          </li>))}</ul>
      )}
    </section>
  );
}
