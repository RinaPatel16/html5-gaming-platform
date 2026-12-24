'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, getMe, refreshMe, ApiError } from '@/lib/client-api';
import type { User } from '@/lib/types';
import { PhoneLogin } from './Phone';

export function AuthForm({ mode }: { mode: 'login' | 'register' }) {
  const router = useRouter();
  const [me, setMe] = useState<User | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [guestProgress, setGuestProgress] = useState<'merge' | 'discard'>('merge');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [ref, setRef] = useState<string | undefined>(undefined);
  const [birthYear, setBirthYear] = useState('');
  const [tooYoung, setTooYoung] = useState(false);
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState('');
  useEffect(() => {
    getMe().then(setMe);
    const r = new URLSearchParams(window.location.search).get('ref');
    if (r && /^[a-z2-9]{8}$/.test(r)) setRef(r);
  }, []);
  const isGuest = me?.kind === 'guest';

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setFieldErrors({});
    try {
      if (mode === 'register') await api('/auth/register', { method: 'POST', body: { email, password, username, birthYear: Number(birthYear), ...(ref ? { ref } : {}) } });
      else if (challenge) await api('/auth/login/mfa', { method: 'POST', body: { challenge, code: code.trim() } });
      else {
        const r = await api<{ mfaRequired?: boolean; challenge?: string }>('/auth/login', { method: 'POST', body: { email, password, guestProgress } });
        if (r.mfaRequired && r.challenge) { setChallenge(r.challenge); return; }
      }
      refreshMe();
      // Return to where the player came from (same-site paths only, never another origin).
      const next = new URLSearchParams(window.location.search).get('next');
      router.push(next && /^\/(?!\/)[\w\-/?=&%.]*$/.test(next) ? next : '/profile');
    } catch (x) {
      const err = x as ApiError;
      if (err.code === 'too_young') { setTooYoung(true); return; }
      if (challenge && err.status === 400) { setChallenge(null); setCode(''); }
      if (Array.isArray(err.details)) setFieldErrors(Object.fromEntries((err.details as { path: string; message: string }[]).map((d) => [d.path, d.message])));
      setError(err.message);
    } finally { setBusy(false); }
  }

  if (tooYoung) return (
    <div className="card" style={{ maxWidth: 440 }} role="status" data-testid="too-young">
      <h1>Thanks for telling us</h1>
      <p>You need to be 13 or older to create an account. You can keep playing every game as a guest: no account and no personal details needed.</p>
      <p className="small muted">Grown-ups can read <Link href="/parents">our page for parents</Link>.</p>
      <Link className="btn" href="/games">Keep playing</Link>
    </div>
  );
  if (challenge) return (
    <form onSubmit={submit} className="card" style={{ maxWidth: 440 }} noValidate>
      <h1>Two-step sign-in</h1>
      <p>Enter the 6-digit code from your authenticator app, or one of your recovery codes.</p>
      <div className="field">
        <label htmlFor="mfa-code">Code</label>
        <input id="mfa-code" autoComplete="one-time-code" inputMode="text" required value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      <button className="btn" disabled={busy} style={{ width: '100%' }}>{busy ? 'Checking…' : 'Verify and sign in'}</button>
    </form>
  );
  if (me?.kind === 'player') return <div className="notice">You&apos;re signed in as <b>{me.displayName}</b>. <Link href="/profile">Go to your profile</Link>.</div>;
  return (
    <>
    <form onSubmit={submit} className="card" style={{ maxWidth: 440 }} noValidate>
      <h1>{mode === 'login' ? 'Sign in' : 'Create your account'}</h1>
      {mode === 'register' && ref && <p className="notice" data-testid="invite-note">A friend invited you. Welcome!</p>}
      {mode === 'register' && isGuest && <p className="notice">Your guest progress (scores, XP, favourites) will be kept.</p>}
      <div className="field">
        <label htmlFor="email">Email</label>
        <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!fieldErrors.email} aria-describedby={fieldErrors.email ? 'email-err' : undefined} />
        {fieldErrors.email && <span id="email-err" className="error-text small">{fieldErrors.email}</span>}
      </div>
      {mode === 'register' && (
        <div className="field">
          <label htmlFor="username">Username</label>
          <input id="username" autoComplete="username" required pattern="[A-Za-z0-9_]{3,20}" value={username} onChange={(e) => setUsername(e.target.value)} aria-describedby="username-hint" aria-invalid={!!fieldErrors.username} />
          <span id="username-hint" className="hint">3–20 letters, numbers or underscores. Shown on leaderboards.</span>
          {fieldErrors.username && <span className="error-text small">{fieldErrors.username}</span>}
        </div>
      )}
      {mode === 'register' && (
        <div className="field">
          <label htmlFor="birth-year">Year you were born</label>
          <input id="birth-year" inputMode="numeric" autoComplete="bday-year" required pattern="[0-9]{4}" value={birthYear} onChange={(e) => setBirthYear(e.target.value.replace(/\D/g, '').slice(0, 4))} aria-describedby="by-hint" aria-invalid={!!fieldErrors.birthYear} />
          <span id="by-hint" className="hint">We only keep an age range, to set up the right privacy options.</span>
          {fieldErrors.birthYear && <span className="error-text small">{fieldErrors.birthYear}</span>}
        </div>
      )}
      <div className="field">
        <label htmlFor="password">Password</label>
        <input id="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={mode === 'register' ? 10 : 1} value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby={mode === 'register' ? 'pw-hint' : undefined} aria-invalid={!!fieldErrors.password} />
        {mode === 'register' && <span id="pw-hint" className="hint">At least 10 characters. A short phrase works well.</span>}
        {fieldErrors.password && <span className="error-text small">{fieldErrors.password}</span>}
      </div>
      {mode === 'login' && isGuest && (
        <fieldset className="field" style={{ border: 0, padding: 0 }}>
          <legend style={{ fontWeight: 600 }}>Progress you made as a guest on this device</legend>
          <label style={{ fontWeight: 400 }}><input type="radio" name="gp" checked={guestProgress === 'merge'} onChange={() => setGuestProgress('merge')} style={{ minHeight: 0 }} /> Add it to my account</label>
          <label style={{ fontWeight: 400 }}><input type="radio" name="gp" checked={guestProgress === 'discard'} onChange={() => setGuestProgress('discard')} style={{ minHeight: 0 }} /> Leave it behind</label>
        </fieldset>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
      <button className="btn" disabled={busy} style={{ width: '100%' }}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
      <p className="small muted" style={{ marginTop: 12 }}>
        {mode === 'login' ? <>New here? <Link href="/register">Create an account</Link>. <Link href="/forgot-password">Forgot your password?</Link></> : <>Already have an account? <Link href="/login">Sign in</Link>. By creating an account you agree to the <Link href="/terms">Terms</Link> and <Link href="/privacy">Privacy notice</Link>.</>}
      </p>
    </form>
    {mode === 'login' && <div className="card" style={{ maxWidth: 440, marginTop: 12 }}><PhoneLogin onChallenge={setChallenge} /></div>}
    </>
  );
}
