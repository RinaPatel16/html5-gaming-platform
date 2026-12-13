'use client';
import { useState } from 'react';
import { api } from '@/lib/client-api';

export function ReportForm({ slug }: { slug: string }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState('broken');
  const [message, setMessage] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [err, setErr] = useState('');
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState('sending');
    try { await api(`/games/${slug}/reports`, { method: 'POST', body: { kind, message } }); setState('sent'); }
    catch (x) { setErr((x as Error).message); setState('error'); }
  }
  if (!open) return <button className="btn ghost small" onClick={() => setOpen(true)}>⚑ Report a problem</button>;
  if (state === 'sent') return <p className="notice" role="status">Thanks. Our team reviews every report. If you want a reply, <a href={`/support?game=${slug}`}>contact support</a>.</p>;
  return (
    <form onSubmit={submit} className="card" style={{ padding: 16 }} aria-label="Report a problem">
      <div className="field">
        <label htmlFor="r-kind">What&apos;s wrong?</label>
        <select id="r-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="broken">Doesn&apos;t load or crashes</option>
          <option value="performance">Slow or laggy</option>
          <option value="controls">Controls don&apos;t work</option>
          <option value="content">Inappropriate content</option>
          <option value="copyright">Copyright concern</option>
          <option value="other">Something else</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor="r-msg">Details</label>
        <textarea id="r-msg" required minLength={3} maxLength={1000} rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
        <span className="hint">Please don&apos;t include personal information.</span>
      </div>
      {state === 'error' && <p className="error-text" role="alert">{err}</p>}
      <div className="row"><button className="btn small" disabled={state === 'sending'}>Send report</button><button type="button" className="btn ghost small" onClick={() => setOpen(false)}>Cancel</button></div>
      <p className="small muted">Want a reply? <a href={`/support?game=${slug}`}>Contact support</a> instead.</p>
    </form>
  );
}
