'use client';
import { useState } from 'react';
import { api, ApiError } from '@/lib/client-api';

const REASONS = [['spam', 'Spam'], ['harassment', 'Harassment or bullying'], ['hate', 'Hate'], ['personal-info', 'Personal information'], ['child-safety', 'Child safety'], ['cheating', 'Cheating'], ['other', 'Something else']] as const;

/** Report a thread, post, review or idea to moderators. */
export function ReportContent({ kind, id }: { kind: 'thread' | 'post' | 'review' | 'idea' | 'media' | 'group'; id: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<string>('spam');
  const [msg, setMsg] = useState<string | null>(null);
  if (msg) return <span className="small muted" role="status">{msg}</span>;
  if (!open) return <button className="btn ghost small" onClick={() => setOpen(true)}>Report</button>;
  return (
    <form className="row" onSubmit={async (e) => { e.preventDefault(); try { setMsg((await api<{ message: string }>('/community/report', { method: 'POST', body: { kind, id, reason } })).message); } catch (err) { setMsg((err as ApiError).message); } }}>
      <label className="small" htmlFor={`rep-${id}`}>Why?</label>
      <select id={`rep-${id}`} value={reason} onChange={(e) => setReason(e.target.value)}>{REASONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      <button className="btn small" type="submit">Send report</button>
      <button className="btn ghost small" type="button" onClick={() => setOpen(false)}>Cancel</button>
    </form>
  );
}
