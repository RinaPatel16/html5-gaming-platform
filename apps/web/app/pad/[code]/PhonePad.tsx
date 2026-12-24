'use client';
import { useEffect, useState } from 'react';
import { api, ensureUser } from '@/lib/client-api';

const BUTTONS: [string, string, string][] = [['up', '▲', 'Up'], ['left', '◀', 'Left'], ['right', '▶', 'Right'], ['down', '▼', 'Down'], ['a', 'A', 'A (Space)'], ['b', 'B', 'B (Enter)'], ['start', '⏸', 'Pause (Escape)']];

/** The phone side of SOC-010: pair with the screen's code, then send button presses. */
export function PhonePad({ code }: { code: string }) {
  const [state, setState] = useState<'pairing' | 'ready' | 'error'>('pairing');
  const [msg, setMsg] = useState('');
  useEffect(() => {
    ensureUser().then(() => api(`/pads/${code}/pair`, { method: 'POST' })).then(() => setState('ready')).catch((e) => { setState('error'); setMsg((e as Error).message); });
  }, [code]);
  const send = (button: string, pressed: boolean) => { void api(`/pads/${code}/input`, { method: 'POST', body: { button, pressed } }).catch(() => undefined); if (pressed) navigator.vibrate?.(10); };
  if (state === 'pairing') return <p role="status">Connecting to the screen…</p>;
  if (state === 'error') return <div className="card stack"><h1>Could not connect</h1><p role="alert">{msg}</p><p>Check the code on the screen and scan again.</p></div>;
  return (
    <div className="stack" data-testid="phone-pad">
      <h1 style={{ fontSize: '1.2rem' }}>Controller connected</h1>
      <div className="phone-pad" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 80px)', gap: 12, justifyContent: 'center', touchAction: 'none', userSelect: 'none' }}>
        {BUTTONS.map(([id, icon, label]) => (
          <button key={id} className="btn" aria-label={label} style={{ height: 80, fontSize: 28 }}
            onPointerDown={(e) => { e.preventDefault(); send(id, true); }} onPointerUp={() => send(id, false)} onPointerCancel={() => send(id, false)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); send(id, true); } }} onKeyUp={(e) => { if (e.key === 'Enter' || e.key === ' ') send(id, false); }}>{icon}</button>
        ))}
      </div>
      <button className="btn ghost small" onClick={() => api(`/pads/${code}`, { method: 'DELETE' }).then(() => setState('error')).then(() => setMsg('Disconnected.'))}>Disconnect</button>
    </div>
  );
}
