'use client';
import { useState } from 'react';
import { api, ensureUser } from '@/lib/client-api';

/** USR-022: reset my progress in one game, with an explicit confirmation step. */
export function ResetGameProgress({ slug, title }: { slug: string; title: string }) {
  const [step, setStep] = useState<'idle' | 'confirm' | 'busy' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);
  async function reset() {
    setStep('busy'); setError(null);
    try { await ensureUser(); await api(`/me/games/${slug}/reset`, { method: 'POST', body: { confirm: slug } }); setStep('done'); setTimeout(() => location.reload(), 900); }
    catch (e) { setError((e as Error).message); setStep('confirm'); }
  }
  if (step === 'done') return <p className="notice small" role="status">Your progress in {title} was reset.</p>;
  if (step === 'idle') return <button className="btn ghost small" onClick={() => setStep('confirm')}>Reset my progress in this game</button>;
  return (
    <div className="notice warn stack" role="group" aria-label={`Reset progress in ${title}`} style={{ gap: 8 }}>
      <p style={{ margin: 0 }}>This clears your saved progress and personal best for <b>{title}</b>. Leaderboard entries, achievements and XP stay.</p>
      {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
      <div className="row">
        <button className="btn danger small" onClick={() => void reset()} disabled={step === 'busy'}>{step === 'busy' ? 'Resetting…' : `Yes, reset ${title}`}</button>
        <button className="btn secondary small" onClick={() => setStep('idle')}>Cancel</button>
      </div>
    </div>
  );
}
