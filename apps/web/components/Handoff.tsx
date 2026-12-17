'use client';
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api, ApiError, ensureUser, getMe } from '@/lib/client-api';

/** "Continue on another device" (PLY-028): a one-time, ten-minute QR code that opens this game, at this level, elsewhere. */
export function Handoff({ slug, title, levels }: { slug: string; title: string; levels: boolean }) {
  const [open, setOpen] = useState(false);
  const [svg, setSvg] = useState<string | null>(null);
  const [info, setInfo] = useState<{ code: string; url: string; guest: boolean; level: number | null } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);
  useEffect(() => { getMe().then((u) => setHidden(!!u?.managed)); }, []);
  if (hidden) return null;
  const make = async () => {
    try {
      await ensureUser();
      const lv = levels ? Number(new URL(window.location.href).searchParams.get('level')) || undefined : undefined;
      const r = await api<{ code: string; path: string; guest: boolean }>('/handoffs', { method: 'POST', body: { game: slug, ...(lv ? { level: lv } : {}) } });
      const url = `${window.location.origin}${r.path}`;
      setSvg(await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }));
      setInfo({ code: r.code, url, guest: r.guest, level: lv ?? null });
      setOpen(true); setMsg(null);
    } catch (e) { setMsg((e as ApiError).message); }
  };
  return (
    <section className="card" aria-labelledby="handoff-h">
      <h2 id="handoff-h">Continue on another device</h2>
      {!open && <button className="btn ghost small" onClick={() => void make()}>Show a QR code</button>}
      {open && info && svg && (
        <div className="row" style={{ alignItems: 'flex-start', gap: 16 }}>
          <div role="img" aria-label={`QR code that opens ${title} on another device`} style={{ width: 168, background: '#fff', padding: 4, borderRadius: 8 }} dangerouslySetInnerHTML={{ __html: svg }} />
          <div className="small">
            <p>Scan with your phone or tablet camera{info.level ? `, to practise from level ${info.level}` : ''}. Or open <b>{info.url.replace(/^https?:\/\//, '')}</b>.</p>
            <p>Code: <b data-testid="handoff-code" style={{ fontFamily: 'monospace' }}>{info.code}</b> · works once, for 10 minutes.</p>
            <p className="muted">{info.guest ? 'Your guest progress moves with the code, so keep it to yourself.' : 'Sign in on the other device to keep your saves and scores together.'}</p>
            <button className="btn ghost small" onClick={() => void make()}>New code</button>
          </div>
        </div>
      )}
      {msg && <p role="status" className="error-text">{msg}</p>}
    </section>
  );
}
