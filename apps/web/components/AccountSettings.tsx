'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, refreshMe } from '@/lib/client-api';

interface Settings { displayName: string; avatar: string; country: string | null; locale: string; showOnLeaderboards: boolean; ageBand: string | null; email: string; emailVerified: boolean; mfaEnabled: boolean; avatars: string[] }
export const AVATAR_EMOJI: Record<string, string> = { star: '⭐', rocket: '🚀', cat: '🐱', fox: '🦊', owl: '🦉', panda: '🐼', robot: '🤖', ghost: '👻', flower: '🌸', planet: '🪐', dragon: '🐉', whale: '🐳' };
const COUNTRIES = ['AU', 'BR', 'CA', 'DE', 'ES', 'FR', 'GB', 'ID', 'IN', 'IT', 'JP', 'KR', 'MX', 'NG', 'NL', 'PH', 'PK', 'PL', 'SE', 'TR', 'US', 'ZA'];
const countryName = (c: string) => { try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(c) ?? c; } catch { return c; } };

/** Profile settings (USR-014), email confirmation (USR-023) and two-step sign-in (USR-013). */
export function AccountSettings() {
  const [s, setS] = useState<Settings | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [disable, setDisable] = useState({ password: '', code: '' });
  const load = useCallback(() => api<Settings>('/me/settings').then(setS).catch(() => undefined), []);
  useEffect(() => { void load(); }, [load]);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); setMsg({ ok: true, text: ok }); await load(); refreshMe(); } catch (e) { setMsg({ ok: false, text: (e as ApiError).message }); }
  };
  if (!s) return null;
  return (
    <div className="stack" data-testid="account-settings">
      <h3>Profile</h3>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      <fieldset style={{ border: 0, padding: 0 }}>
        <legend>Avatar</legend>
        <div className="row" role="radiogroup" aria-label="Avatar">
          {s.avatars.map((a) => <button key={a} type="button" role="radio" aria-checked={s.avatar === a} aria-label={a} className={`chip ${s.avatar === a ? 'active' : ''}`} onClick={() => run(() => api('/me/settings', { method: 'PATCH', body: { avatar: a } }), 'Avatar saved.')}>{AVATAR_EMOJI[a] ?? a}</button>)}
        </div>
      </fieldset>
      <div className="row">
        <div className="field"><label htmlFor="set-country">Country (optional)</label>
          <select id="set-country" value={s.country ?? ''} onChange={(e) => run(() => api('/me/settings', { method: 'PATCH', body: { country: e.target.value || null } }), 'Country saved.')}>
            <option value="">Prefer not to say</option>{COUNTRIES.map((c) => <option key={c} value={c}>{countryName(c)}</option>)}
          </select></div>
        <div className="field"><label htmlFor="set-lang">Language</label><select id="set-lang" value={s.locale} disabled><option value="en">English (more coming)</option></select></div>
      </div>
      <label><input type="checkbox" checked={s.showOnLeaderboards} onChange={(e) => run(() => api('/me/settings', { method: 'PATCH', body: { showOnLeaderboards: e.target.checked } }), 'Leaderboard privacy saved.')} /> Show my name on public leaderboards (otherwise you appear as “Player” and a short code)</label>
      {s.ageBand === '13-15' && <p className="small muted">Because you are under 16, your name is hidden on leaderboards unless you choose to show it.</p>}

      <h3>Email</h3>
      <p>{s.email} · {s.emailVerified ? <span className="badge verified">Confirmed</span> : <>Not confirmed yet. <button className="btn ghost small" onClick={() => run(() => api('/auth/verify-email/resend', { method: 'POST', body: {} }), 'We sent you a new confirmation link.')}>Send a new link</button></>}</p>

      <h3>Two-step sign-in</h3>
      {s.mfaEnabled ? (
        <>
          <p><span className="badge verified">On</span> You will be asked for a code from your authenticator app when you sign in.</p>
          {codes && <div className="notice" data-testid="recovery-codes"><p><b>Save these recovery codes somewhere safe.</b> Each works once if you lose your phone. We won&apos;t show them again.</p><pre>{codes.join('\n')}</pre></div>}
          <form className="row" onSubmit={(e) => { e.preventDefault(); void run(() => api('/me/mfa/disable', { method: 'POST', body: disable }), 'Two-step sign-in is off.'); }}>
            <div className="field"><label htmlFor="mfa-off-pw">Password</label><input id="mfa-off-pw" type="password" autoComplete="current-password" value={disable.password} onChange={(e) => setDisable({ ...disable, password: e.target.value })} /></div>
            <div className="field"><label htmlFor="mfa-off-code">Current code</label><input id="mfa-off-code" inputMode="numeric" autoComplete="one-time-code" value={disable.code} onChange={(e) => setDisable({ ...disable, code: e.target.value })} /></div>
            <button className="btn small secondary">Turn off</button>
          </form>
        </>
      ) : setup ? (
        <form onSubmit={(e) => { e.preventDefault(); void run(async () => { const r = await api<{ recoveryCodes: string[] }>('/me/mfa/enable', { method: 'POST', body: { code: code.trim() } }); setCodes(r.recoveryCodes); setSetup(null); }, 'Two-step sign-in is on.'); }}>
          <p>Add this key to an authenticator app (for example one built into your password manager), then type the 6-digit code it shows.</p>
          <p><code data-testid="mfa-secret" style={{ wordBreak: 'break-all' }}>{setup.secret}</code></p>
          <p className="small"><a href={setup.otpauthUri}>Open in an authenticator app on this device</a></p>
          <div className="field"><label htmlFor="mfa-code-set">6-digit code</label><input id="mfa-code-set" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} /></div>
          <button className="btn small">Turn on</button>
        </form>
      ) : (
        <button className="btn small secondary" onClick={() => run(async () => setSetup(await api('/me/mfa/setup', { method: 'POST', body: {} })), 'Scan or type the key below.')}>Set up two-step sign-in</button>
      )}
    </div>
  );
}
