'use client';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api } from '@/lib/client-api';

/** Double opt-in signup, confirmation and one-click unsubscribe (SEO-005). */
export function Newsletter() {
  const params = useSearchParams();
  const confirm = params.get('confirm');
  const unsubscribe = params.get('unsubscribe');
  const [email, setEmail] = useState('');
  const [consent, setConsent] = useState(false);
  const [age, setAge] = useState(false);
  const [state, setState] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (confirm) api('/newsletter/confirm', { method: 'POST', body: { token: confirm } }).then(() => setState({ ok: true, text: 'You are subscribed. Thanks! Every email has an unsubscribe link.' })).catch((e) => setState({ ok: false, text: (e as Error).message }));
  }, [confirm]);

  async function leave() {
    try { await api('/newsletter/unsubscribe', { method: 'POST', body: { token: unsubscribe } }); setState({ ok: true, text: 'You are unsubscribed. We will not email you again.' }); }
    catch (e) { setState({ ok: false, text: (e as Error).message }); }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try { const r = await api<{ message: string }>('/newsletter', { method: 'POST', body: { email, consent, olderThan16: age } }); setState({ ok: true, text: r.message }); setEmail(''); }
    catch (err) { setState({ ok: false, text: (err as Error).message }); } finally { setBusy(false); }
  }

  if (unsubscribe) return (
    <section className="card stack">
      <p>Stop receiving the newsletter?</p>
      <div><button className="btn" onClick={() => void leave()} disabled={state?.ok}>Unsubscribe</button></div>
      {state && <p className={state.ok ? 'notice' : 'error-text'} role={state.ok ? 'status' : 'alert'}>{state.text}</p>}
    </section>
  );
  if (confirm) return <section className="card">{state ? <p className={state.ok ? 'notice' : 'error-text'} role={state.ok ? 'status' : 'alert'}>{state.text}</p> : <p className="muted">Confirming…</p>}</section>;
  return (
    <form className="card stack" style={{ gap: 10 }} onSubmit={submit}>
      <label htmlFor="nl-email">Email</label>
      <input id="nl-email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      <label><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> Send me the Joyloop newsletter about new games and guides, at most twice a month. I can unsubscribe at any time.</label>
      <label><input type="checkbox" checked={age} onChange={(e) => setAge(e.target.checked)} /> I am 16 or older.</label>
      <p className="small muted">We send one email to confirm it is you. Nothing else is sent until you confirm. See the <a href="/privacy">privacy notice</a>.</p>
      <div><button className="btn" disabled={busy || !consent || !age}>Subscribe</button></div>
      {state && <p className={state.ok ? 'notice' : 'error-text'} role={state.ok ? 'status' : 'alert'}>{state.text}</p>}
    </form>
  );
}
