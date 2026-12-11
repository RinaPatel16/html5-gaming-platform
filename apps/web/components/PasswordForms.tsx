'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, type ApiError } from '@/lib/client-api';

function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(fn: () => Promise<void>) {
    setBusy(true); setError(null);
    try { await fn(); } catch (x) {
      const e = x as ApiError;
      const detail = Array.isArray(e.details) ? (e.details as { message: string }[])[0]?.message : null;
      setError(detail ?? e.message);
    } finally { setBusy(false); }
  }
  return { busy, error, run };
}

export function ForgotPasswordForm() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const { busy, error, run } = useSubmit();
  return (
    <form className="card" style={{ maxWidth: 440 }} noValidate onSubmit={(e) => { e.preventDefault(); void run(async () => { const r = await api<{ message: string }>('/auth/password/forgot', { method: 'POST', body: { email } }); setSent(r.message); }); }}>
      <h1>Forgot your password?</h1>
      {sent ? <p className="notice" role="status">{sent} The link works for 30 minutes.</p> : <>
        <p className="muted">Enter the email you signed up with and we&apos;ll send you a link to choose a new password.</p>
        <div className="field">
          <label htmlFor="email">Email</label>
          <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        {error && <p className="error-text" role="alert">{error}</p>}
        <button className="btn" disabled={busy} style={{ width: '100%' }}>{busy ? 'Please wait…' : 'Send reset link'}</button>
      </>}
      <p className="small muted" style={{ marginTop: 12 }}><Link href="/login">Back to sign in</Link></p>
    </form>
  );
}

export function ResetPasswordForm({ token }: { token: string }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [done, setDone] = useState(false);
  const { busy, error, run } = useSubmit();
  if (!token) return <div className="card" style={{ maxWidth: 440 }}><h1>Reset link missing</h1><p>Open the link from your email again, or <Link href="/forgot-password">ask for a new one</Link>.</p></div>;
  if (done) return <div className="card" style={{ maxWidth: 440 }}><h1>Password changed</h1><p role="status">For safety we signed you out everywhere. <Link href="/login">Sign in with your new password</Link>.</p></div>;
  const mismatch = confirm.length > 0 && confirm !== password;
  return (
    <form className="card" style={{ maxWidth: 440 }} noValidate onSubmit={(e) => { e.preventDefault(); if (mismatch) return; void run(async () => { await api('/auth/password/reset', { method: 'POST', body: { token, password } }); setDone(true); }); }}>
      <h1>Choose a new password</h1>
      <div className="field">
        <label htmlFor="password">New password</label>
        <input id="password" type="password" autoComplete="new-password" required minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby="pw-hint" />
        <span id="pw-hint" className="hint">At least 10 characters. A short phrase works well.</span>
      </div>
      <div className="field">
        <label htmlFor="confirm">Repeat new password</label>
        <input id="confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-invalid={mismatch} aria-describedby={mismatch ? 'confirm-err' : undefined} />
        {mismatch && <span id="confirm-err" className="error-text small">The passwords don&apos;t match</span>}
      </div>
      {error && <p className="error-text" role="alert">{error} {error.includes('expired') && <Link href="/forgot-password">Get a new link</Link>}</p>}
      <button className="btn" disabled={busy || mismatch} style={{ width: '100%' }}>{busy ? 'Please wait…' : 'Save new password'}</button>
    </form>
  );
}

export function ChangePasswordForm() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [ok, setOk] = useState(false);
  const { busy, error, run } = useSubmit();
  return (
    <form className="stack" style={{ maxWidth: 440 }} noValidate onSubmit={(e) => { e.preventDefault(); void run(async () => { await api('/auth/password/change', { method: 'POST', body: { currentPassword: current, newPassword: next } }); setOk(true); setCurrent(''); setNext(''); }); }}>
      <h3>Change password</h3>
      <div className="field"><label htmlFor="cur-pw">Current password</label><input id="cur-pw" type="password" autoComplete="current-password" value={current} onChange={(e) => { setCurrent(e.target.value); setOk(false); }} /></div>
      <div className="field"><label htmlFor="new-pw">New password</label><input id="new-pw" type="password" autoComplete="new-password" minLength={10} value={next} onChange={(e) => { setNext(e.target.value); setOk(false); }} /></div>
      {error && <p className="error-text" role="alert">{error}</p>}
      {ok && <p className="notice" role="status">Password changed. Other devices have been signed out.</p>}
      <div><button className="btn secondary" disabled={busy || !current || !next}>{busy ? 'Please wait…' : 'Change password'}</button></div>
    </form>
  );
}
