'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

/** REC-002: turn personal recommendations off, or start them fresh. */
export function PersonalisationSettings() {
  const [on, setOn] = useState<boolean | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { api<{ personalised: boolean }>('/me/personalisation').then((r) => setOn(r.personalised)).catch(() => undefined); }, []);
  if (on === null) return null;
  return (
    <div data-testid="personalisation">
      <h3>Recommendations</h3>
      <label><input type="checkbox" checked={on} onChange={async (e) => { const v = e.target.checked; setOn(v); await api('/me/personalisation', { method: 'PUT', body: { personalised: v } }); setMsg(v ? 'Personal picks are on.' : 'Personal picks are off. You will see the same picks as everyone else.'); }} /> Suggest games based on what I play here</label>
      <div className="row" style={{ marginTop: 8 }}>
        <button className="btn small secondary" onClick={async () => { await api('/me/personalisation/reset', { method: 'POST', body: {} }); setMsg('Done. Suggestions will only use games you play from now on.'); }}>Reset my suggestions</button>
      </div>
      {msg && <p className="small" role="status">{msg}</p>}
    </div>
  );
}
