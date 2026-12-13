'use client';
import { useState } from 'react';
import { api, ApiError } from '@/lib/client-api';

export function SecurityReportForm() {
  const [f, setF] = useState({ summary: '', details: '', contact: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <form className="card" onSubmit={async (e) => {
      e.preventDefault();
      try { const r = await api<{ message: string }>('/security-reports', { method: 'POST', body: { summary: f.summary, details: f.details, ...(f.contact ? { contact: f.contact } : {}) } }); setMsg({ ok: true, text: r.message }); setF({ summary: '', details: '', contact: '' }); }
      catch (x) { setMsg({ ok: false, text: (x as ApiError).message }); }
    }}>
      <h2>Send a report</h2>
      <div className="field"><label htmlFor="sr-summary">Summary</label><input id="sr-summary" required value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} /></div>
      <div className="field"><label htmlFor="sr-details">Steps to reproduce and impact</label><textarea id="sr-details" required rows={6} value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} /></div>
      <div className="field"><label htmlFor="sr-contact">How can we reach you? (optional)</label><input id="sr-contact" value={f.contact} onChange={(e) => setF({ ...f, contact: e.target.value })} /></div>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      <button className="btn">Send report</button>
    </form>
  );
}
