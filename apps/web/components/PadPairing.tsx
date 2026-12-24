'use client';
import QRCode from 'qrcode';
import { useEffect, useRef, useState } from 'react';
import { api, apiBase, ensureUser } from '@/lib/client-api';
import { SITE_URL } from '@/lib/config';

/** SOC-010: show a QR code a phone scans to become this screen's controller. Its buttons reach the game as key presses. */
export function PadPairing() {
  const [pad, setPad] = useState<{ code: string; url: string; svg: string } | null>(null);
  const [paired, setPaired] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const es = useRef<EventSource | null>(null);
  useEffect(() => () => es.current?.close(), []);
  async function start() {
    setErr(null);
    try {
      await ensureUser();
      const p = await api<{ code: string; path: string }>('/pads', { method: 'POST' });
      const url = `${typeof window !== 'undefined' ? window.location.origin : SITE_URL}${p.path}`;
      setPad({ code: p.code, url, svg: await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) });
      const src = new EventSource(`${apiBase()}/api/v1/pads/${p.code}/events`, { withCredentials: true });
      src.addEventListener('state', (e) => { const d = JSON.parse((e as MessageEvent).data) as { paired: boolean; ended?: boolean }; setPaired(d.paired); if (d.ended) { src.close(); setPad(null); } });
      src.addEventListener('input', (e) => window.dispatchEvent(new CustomEvent('h5:pad', { detail: JSON.parse((e as MessageEvent).data) })));
      es.current = src;
    } catch (e) { setErr((e as Error).message); }
  }
  async function stop() { if (pad) await api(`/pads/${pad.code}`, { method: 'DELETE' }).catch(() => undefined); es.current?.close(); setPad(null); setPaired(false); }
  if (!pad) return <div className="row"><button className="btn secondary small" onClick={start}>📱 Use a phone as a controller</button>{err && <span className="error-text small" role="alert">{err}</span>}</div>;
  return (
    <div className="card row" data-testid="pad-pairing" style={{ alignItems: 'center', gap: 16 }}>
      <div style={{ width: 120 }} aria-hidden dangerouslySetInnerHTML={{ __html: pad.svg }} />
      <div className="stack" style={{ gap: 4 }}>
        <p style={{ margin: 0 }} role="status">{paired ? 'Phone connected. Its buttons now control the game.' : <>Scan with your phone, or open <b>{pad.url.replace(/^https?:\/\//, '')}</b></>}</p>
        <p className="small muted" style={{ margin: 0 }}>Code: <b data-testid="pad-code">{pad.code}</b></p>
        <button className="btn ghost small" onClick={stop}>Stop using the phone</button>
      </div>
    </div>
  );
}
