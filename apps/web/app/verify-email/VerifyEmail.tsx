'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, ApiError } from '@/lib/client-api';

/** Confirms the email address (USR-023). A button press, not page load, uses the token, so link scanners can't burn it. */
export function VerifyEmail({ token }: { token: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const [msg, setMsg] = useState('');
  if (!token) return <div className="card" style={{ maxWidth: 440 }}><h1>Link missing</h1><p>Open the link from your email again, or send a new one from your <Link href="/profile?tab=privacy">profile</Link>.</p></div>;
  if (state === 'done') return <div className="card" style={{ maxWidth: 440 }} role="status"><h1>Email confirmed</h1><p>Thanks! Your address is confirmed.</p><Link className="btn" href="/profile">Go to your profile</Link></div>;
  return (
    <div className="card" style={{ maxWidth: 440 }}>
      <h1>Confirm your email</h1>
      <p>Press the button to confirm this address belongs to you.</p>
      {state === 'error' && <p className="error-text" role="alert">{msg}</p>}
      <button className="btn" disabled={state === 'busy'} onClick={async () => {
        setState('busy');
        try { await api('/auth/verify-email', { method: 'POST', body: { token } }); setState('done'); }
        catch (e) { setMsg((e as ApiError).message); setState('error'); }
      }}>{state === 'busy' ? 'Confirming…' : 'Confirm my email'}</button>
    </div>
  );
}
