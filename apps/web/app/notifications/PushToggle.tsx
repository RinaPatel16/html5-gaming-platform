'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

const toKey = (b64: string) => { const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4)); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };

/** Push notifications for this browser (OPS-010): off until the player turns them on here. */
export function PushToggle() {
  const [state, setState] = useState<'unsupported' | 'off' | 'on' | 'blocked' | 'loading'>('loading');
  const [msg, setMsg] = useState('');
  useEffect(() => {
    void (async () => {
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) { setState('unsupported'); return; }
      if (Notification.permission === 'denied') { setState('blocked'); return; }
      const reg = await navigator.serviceWorker.getRegistration();
      setState((await reg?.pushManager.getSubscription()) ? 'on' : 'off');
    })().catch(() => setState('unsupported'));
  }, []);
  const turnOn = async () => {
    setMsg('');
    try {
      const { publicKey } = await api<{ publicKey: string | null }>('/push/key');
      if (!publicKey) throw new Error('Push is not set up on this server yet.');
      if ((await Notification.requestPermission()) !== 'granted') { setState('blocked'); return; }
      const reg = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(publicKey) });
      await api('/me/push/subscriptions', { method: 'POST', body: sub.toJSON() });
      setState('on');
    } catch (e) { setMsg((e as Error).message); }
  };
  const turnOff = async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) { await api('/me/push/subscriptions', { method: 'DELETE', body: { endpoint: sub.endpoint } }).catch(() => undefined); await sub.unsubscribe(); }
    setState('off');
  };
  return (
    <div className="stack" data-testid="push-toggle">
      <strong>Push notifications in this browser</strong>
      {state === 'unsupported' && <p className="small muted">This browser doesn&apos;t support push notifications.</p>}
      {state === 'blocked' && <p className="small muted">Notifications are blocked for this site in your browser settings.</p>}
      {state === 'off' && <><p className="small muted">Off. Turn it on to get your notices here even when the site is closed. Never during your quiet hours.</p><button className="btn small" onClick={() => void turnOn()}>Turn on push</button></>}
      {state === 'on' && <div className="row"><span className="small">On in this browser.</span><button className="btn ghost small" onClick={() => void api('/me/push/test', { method: 'POST' }).then(() => setMsg('Test sent.')).catch((e) => setMsg((e as Error).message))}>Send a test</button><button className="btn ghost small" onClick={() => void turnOff()}>Turn off push</button></div>}
      {msg && <p className="small" role="status">{msg}</p>}
    </div>
  );
}
