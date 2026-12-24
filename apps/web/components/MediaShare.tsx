'use client';
import { useCallback, useEffect, useState } from 'react';
import { API_URL } from '@/lib/config';
import { api, ApiError, getMe, apiBase } from '@/lib/client-api';
import { ReportContent } from './ReportContent';

interface Media { id: string; kind: 'image' | 'video'; mime: string; caption: string; credit: string; status: string; url: string; author?: string; mine: boolean; reviewNote?: string | null }
const STATUS: Record<string, string> = { pending: 'Waiting for a moderator', rejected: 'Not published', approved: 'Public' };

/**
 * Player screenshots and clips for a game (SOC-016, SOC-017). Uploads are 16+, need the player's consent, have their
 * metadata stripped on the server and stay private until a moderator approves them.
 */
export function MediaShare({ slug, title }: { slug: string; title: string }) {
  const [items, setItems] = useState<Media[] | null>(null);
  const [canShare, setCanShare] = useState<'yes' | 'guest'>('guest');
  const [file, setFile] = useState<Blob | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [caption, setCaption] = useState('');
  const [credit, setCredit] = useState('');
  const [consent, setConsent] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { api<{ items: Media[] }>(`/games/${slug}/media`).then((r) => setItems(r.items)).catch(() => setItems([])); }, [slug]);
  useEffect(() => {
    load();
    getMe().then((u) => setCanShare(u?.kind === 'player' ? 'yes' : 'guest')); // the server refuses under-16s with a clear message
    const onShot = (e: Event) => {
      const d = (e as CustomEvent<{ slug: string; dataUrl: string }>).detail;
      if (d.slug !== slug) return;
      // Decode here rather than fetch(dataUrl): the page's connect-src policy rightly refuses data: URLs.
      const m = /^data:(image\/(?:jpeg|png));base64,(.+)$/.exec(d.dataUrl);
      if (!m) return;
      const bin = atob(m[2]!);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      setFile(new Blob([bytes], { type: m[1] })); setPreview(d.dataUrl); setMsg('Screenshot ready. Add a caption and share it below.');
      document.getElementById('media-share')?.scrollIntoView({ block: 'nearest' });
    };
    window.addEventListener('h5:screenshot', onShot);
    return () => window.removeEventListener('h5:screenshot', onShot);
  }, [slug, load]);
  useEffect(() => () => { if (preview?.startsWith('blob:')) URL.revokeObjectURL(preview); }, [preview]);

  const pick = (f: File | undefined) => {
    if (!f) return;
    setFile(f);
    setPreview(f.type.startsWith('image/') ? URL.createObjectURL(f) : null);
    setMsg(null);
  };
  const share = async () => {
    if (!file || !consent) return;
    setBusy(true);
    try {
      const q = new URLSearchParams({ game: slug, caption, credit, consent: 'yes' });
      const res = await fetch(`${apiBase()}/api/v1/media?${q}`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/octet-stream', 'x-h5-client': 'web' }, body: file });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new ApiError(res.status, data?.error?.code ?? 'error', data?.error?.message ?? 'Upload failed');
      setMsg(data.note); setFile(null); setPreview(null); setCaption(''); setCredit(''); setConsent(false); load();
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };
  const remove = async (id: string) => { try { await api(`/media/${id}`, { method: 'DELETE' }); load(); } catch (e) { setMsg((e as ApiError).message); } };

  return (
    <section className="section" aria-labelledby="player-media-h" id="media-share">
      <h2 id="player-media-h">Player screenshots and clips</h2>
      {items?.length === 0 && <p className="muted small">No shared pictures yet.</p>}
      {!!items?.length && (
        <ul className="grid-cards">
          {items.map((m) => (
            <li key={m.id} className="card">
              {m.kind === 'image'
                ? <img src={`${API_URL}${m.url}`} alt={m.caption || `Screenshot of ${title}`} loading="lazy" style={{ width: '100%', borderRadius: 8 }} />
                : <video src={`${API_URL}${m.url}`} controls preload="none" style={{ width: '100%', borderRadius: 8 }} aria-label={m.caption || `Clip of ${title}`} />}
              {m.caption && <p className="small">{m.caption}</p>}
              <p className="small muted">{m.author && `by ${m.author}`}{m.credit && ` · credit: ${m.credit}`}</p>
              {m.mine && <p className="small"><span className="badge">{STATUS[m.status] ?? m.status}</span>{m.reviewNote && ` ${m.reviewNote}`} <button className="btn ghost small" onClick={() => void remove(m.id)}>Delete</button></p>}
              {!m.mine && canShare !== 'guest' && <ReportContent kind="media" id={m.id} />}
            </li>
          ))}
        </ul>
      )}
      {canShare === 'yes' && (
        <form className="card" onSubmit={(e) => { e.preventDefault(); void share(); }}>
          <p className="small">For players 16 and over. Share a screenshot (📷 in the player) or upload a picture (PNG or JPEG, up to 5 MB) or a clip (MP4 or WebM, up to 50 MB). We remove hidden details like location from pictures, and a moderator checks everything first.</p>
          <div className="field"><label htmlFor="media-file">Picture or clip</label><input id="media-file" type="file" accept="image/png,image/jpeg,video/mp4,video/webm" onChange={(e) => pick(e.target.files?.[0])} /></div>
          {preview && <img src={preview} alt="Preview of your screenshot" style={{ maxWidth: 240, borderRadius: 8 }} />}
          <div className="field"><label htmlFor="media-caption">Caption (optional)</label><input id="media-caption" value={caption} maxLength={200} onChange={(e) => setCaption(e.target.value)} /></div>
          <div className="field"><label htmlFor="media-credit">Credit (optional, e.g. your player name)</label><input id="media-credit" value={credit} maxLength={80} onChange={(e) => setCredit(e.target.value)} /></div>
          <label className="row small"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> I made this, it shows no one&apos;s personal details, and I agree to it being shown on Joyloop. I can delete it at any time.</label>
          <button className="btn small" type="submit" disabled={!file || !consent || busy}>{busy ? 'Sharing…' : 'Share'}</button>
        </form>
      )}
      {canShare === 'guest' && <p className="small muted">Create a free account to share screenshots.</p>}
      {msg && <p role="status" className="notice">{msg}</p>}
    </section>
  );
}
