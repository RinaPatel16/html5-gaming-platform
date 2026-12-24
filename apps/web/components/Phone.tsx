'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, refreshMe } from '@/lib/client-api';

/** A verified phone on the account (USR-011). Shown only while phone sign-in is switched on. */
export function PhoneSettings() {
  const [state, setState] = useState<{ available: boolean; phone: { masked: string } | null } | null>(null);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = () => api<typeof state>('/me/phone').then(setState).catch(() => undefined);
  useEffect(() => { void load(); }, []);
  if (!state?.available) return null;
  const run = async (f: () => Promise<unknown>, ok?: string) => { setMsg(null); try { await f(); if (ok) setMsg({ ok: true, text: ok }); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } };
  return (
    <div className="stack" data-testid="phone-settings">
      <h3>Phone sign-in</h3>
      {state.phone ? (
        <p>Verified phone: <b>{state.phone.masked}</b>. <button className="btn ghost small" onClick={() => run(async () => { await api('/me/phone', { method: 'DELETE' }); await load(); }, 'Phone removed.')}>Remove phone</button></p>
      ) : sentTo ? (
        <form className="row" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api('/me/phone/verify', { method: 'POST', body: { phone, code } }); setSentTo(null); setCode(''); await load(); }, 'Phone verified. You can now sign in with a code.'); }}>
          <div className="field"><label htmlFor="phone-code">Code sent to {sentTo}</label><input id="phone-code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} /></div>
          <button className="btn small">Verify phone</button>
        </form>
      ) : (
        <form className="row" onSubmit={(e) => { e.preventDefault(); void run(async () => setSentTo((await api<{ to: string }>('/me/phone/start', { method: 'POST', body: { phone } })).to)); }}>
          <div className="field"><label htmlFor="phone-number">Phone number, with country code</label><input id="phone-number" type="tel" autoComplete="tel" placeholder="+91 98765 43210" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
          <button className="btn small">Send code</button>
        </form>
      )}
      <p className="small muted">We use your number only to send sign-in codes. It is never shown to other players.</p>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
    </div>
  );
}

/** Sign in with a code to a verified phone (USR-011). Accounts with two-step sign-in finish on the authenticator step. */
export function PhoneLogin({ onChallenge }: { onChallenge: (c: string) => void }) {
  const router = useRouter();
  const [available, setAvailable] = useState(false);
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api<{ available: boolean }>('/auth/phone').then((r) => setAvailable(r.available)).catch(() => undefined); }, []);
  if (!available) return null;
  if (!open) return <button type="button" className="btn ghost" style={{ width: '100%' }} onClick={() => setOpen(true)}>Sign in with a phone code instead</button>;
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    try {
      if (!sent) { await api('/auth/phone/start', { method: 'POST', body: { phone } }); setSent(true); return; }
      const r = await api<{ mfaRequired?: boolean; challenge?: string }>('/auth/phone/verify', { method: 'POST', body: { phone, code } });
      if (r.mfaRequired && r.challenge) { onChallenge(r.challenge); return; }
      refreshMe(); router.push('/profile');
    } catch (x) { setErr((x as Error).message); }
  }
  return (
    <form onSubmit={submit} className="stack" data-testid="phone-login" noValidate>
      <div className="field"><label htmlFor="login-phone">Phone number, with country code</label><input id="login-phone" type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} disabled={sent} /></div>
      {sent && <>
        <p className="small" role="status">If this number is on an account, we sent it a code.</p>
        <div className="field"><label htmlFor="login-phone-code">Code</label><input id="login-phone-code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} /></div>
      </>}
      {err && <p className="error-text" role="alert">{err}</p>}
      <button className="btn secondary">{sent ? 'Sign in' : 'Send code'}</button>
    </form>
  );
}
