'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Coll { slug: string; title: string; description: string; kind: string; visible: boolean; games: { slug: string; title: string; note?: string }[] }
interface Banner { id: string; title: string; body: string; link: string | null; visible: boolean; live: boolean; starts_at: string; ends_at: string | null }

/** Collections (DIS-014), banners (DIS-011) and update notes (GD-017). Every change needs a reason (audited). */
export function AdminDiscovery({ isAdmin }: { isAdmin: boolean }) {
  const [colls, setColls] = useState<Coll[]>([]);
  const [banners, setBanners] = useState<Banner[]>([]);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [newColl, setNewColl] = useState({ slug: '', title: '' });
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState({ title: '', body: '', link: '', endsAt: '' });
  const [notes, setNotes] = useState({ slug: '', version: '', notes: '' });

  const load = useCallback(async () => {
    const [c, b] = await Promise.all([api<{ items: Coll[] }>('/admin/collections'), api<{ items: Banner[] }>('/admin/banners')]);
    setColls(c.items); setBanners(b.items);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function change(label: string, fn: (r: string) => Promise<unknown>) {
    if (reason.trim().length < 3) { setMsg({ ok: false, text: 'Write a reason for the change first (at least 3 characters).' }); return; }
    try { await fn(reason.trim()); setMsg({ ok: true, text: `${label}: saved.` }); await load(); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }

  return (
    <section className="card" aria-labelledby="disc-h">
      <h2 id="disc-h">Collections, banners and update notes</h2>
      <div className="field"><label htmlFor="disc-reason">Reason for discovery changes</label><input id="disc-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. weekend playlist" /></div>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}

      <h3>Collections</h3>
      <table className="table"><thead><tr><th>Collection</th><th>Games (slugs, in order)</th><th>Shown</th><th /></tr></thead>
        <tbody>{colls.map((c) => (
          <tr key={c.slug}>
            <td><b>{c.title}</b><div className="small muted">/collections/{c.slug}</div></td>
            <td><input aria-label={`Games in ${c.title}`} value={edit[c.slug] ?? c.games.map((g) => g.slug).join(', ')} onChange={(e) => setEdit({ ...edit, [c.slug]: e.target.value })} />
              <button className="btn ghost small" onClick={() => change(`Games in ${c.title}`, (r) => api(`/admin/collections/${c.slug}`, { method: 'PATCH', body: { reason: r, games: (edit[c.slug] ?? '').split(',').map((s) => s.trim()).filter(Boolean).map((slug) => ({ slug, note: c.games.find((g) => g.slug === slug)?.note ?? '' })) } }))}>Save games</button></td>
            <td><button className="btn ghost small" aria-label={`${c.visible ? 'Hide' : 'Show'} collection ${c.title}`} onClick={() => change(c.title, (r) => api(`/admin/collections/${c.slug}`, { method: 'PATCH', body: { visible: !c.visible, reason: r } }))}>{c.visible ? 'Hide' : 'Show'}</button></td>
            <td>{isAdmin && <button className="btn ghost small" aria-label={`Delete collection ${c.title}`} onClick={() => change(`Deleted ${c.title}`, (r) => api(`/admin/collections/${c.slug}`, { method: 'DELETE', body: { reason: r } }))}>Delete</button>}</td>
          </tr>))}</tbody></table>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void change('New collection', (r) => api('/admin/collections', { method: 'POST', body: { ...newColl, reason: r } })); }}>
        <div className="field"><label htmlFor="nc-title">New collection title</label><input id="nc-title" value={newColl.title} onChange={(e) => setNewColl({ title: e.target.value, slug: e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') })} /></div>
        <button className="btn small">Add collection</button>
      </form>

      <h3>Banners</h3>
      {banners.length ? <table className="table"><tbody>{banners.map((b) => (
        <tr key={b.id}><td><b>{b.title}</b> <span className="small muted">{b.body}</span></td><td>{b.link ?? '–'}</td><td>{b.live ? 'Live' : b.visible ? 'Scheduled' : 'Hidden'}</td>
          <td><button className="btn ghost small" onClick={() => change(b.title, (r) => api(`/admin/banners/${b.id}`, { method: 'PATCH', body: { visible: !b.visible, reason: r } }))}>{b.visible ? 'Hide' : 'Show'}</button>
            <button className="btn ghost small" aria-label={`Delete banner ${b.title}`} onClick={() => change(`Deleted ${b.title}`, (r) => api(`/admin/banners/${b.id}`, { method: 'DELETE', body: { reason: r } }))}>Delete</button></td></tr>))}</tbody></table> : <p className="muted small">No banners.</p>}
      <form className="row" onSubmit={(e) => { e.preventDefault(); void change('New banner', (r) => api('/admin/banners', { method: 'POST', body: { title: banner.title, body: banner.body, link: banner.link || null, endsAt: banner.endsAt ? new Date(banner.endsAt).toISOString() : null, reason: r } })); }}>
        <div className="field"><label htmlFor="bn-title">Banner title</label><input id="bn-title" value={banner.title} onChange={(e) => setBanner({ ...banner, title: e.target.value })} /></div>
        <div className="field"><label htmlFor="bn-body">Banner text</label><input id="bn-body" value={banner.body} onChange={(e) => setBanner({ ...banner, body: e.target.value })} /></div>
        <div className="field"><label htmlFor="bn-link">Link (site path)</label><input id="bn-link" placeholder="/quests" value={banner.link} onChange={(e) => setBanner({ ...banner, link: e.target.value })} /></div>
        <div className="field"><label htmlFor="bn-end">Ends</label><input id="bn-end" type="datetime-local" value={banner.endsAt} onChange={(e) => setBanner({ ...banner, endsAt: e.target.value })} /></div>
        <button className="btn small">Add banner</button>
      </form>

      <h3>Update notes</h3>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void change('Update notes', (r) => api(`/admin/games/${notes.slug}/updates`, { method: 'POST', body: { version: notes.version, notes: notes.notes, reason: r } })); }}>
        <div className="field"><label htmlFor="un-slug">Game (slug)</label><input id="un-slug" value={notes.slug} onChange={(e) => setNotes({ ...notes, slug: e.target.value.trim() })} /></div>
        <div className="field"><label htmlFor="un-ver">Version</label><input id="un-ver" value={notes.version} onChange={(e) => setNotes({ ...notes, version: e.target.value })} /></div>
        <div className="field"><label htmlFor="un-notes">What changed</label><input id="un-notes" value={notes.notes} onChange={(e) => setNotes({ ...notes, notes: e.target.value })} /></div>
        <button className="btn small">Publish notes</button>
      </form>
    </section>
  );
}
