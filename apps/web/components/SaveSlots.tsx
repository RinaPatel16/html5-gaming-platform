'use client';
import { useEffect, useRef, useState } from 'react';
import { api, ensureUser } from '@/lib/client-api';

interface Slot { slot: number; label: string | null; used: boolean; updatedAt: string | null; locked?: boolean }

/** PLY-026: three save slots per game (six with Premium, MON-003), a label for each, and export/import of saves as a file. */
export function SaveSlots({ slug, title }: { slug: string; title: string }) {
  const [open, setOpen] = useState(false);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [active, setActive] = useState(1);
  const [limit, setLimit] = useState(3);
  const [msg, setMsg] = useState<string | null>(null);
  const [importTo, setImportTo] = useState<number | null>(null);
  const [editing, setEditing] = useState<{ slot: number; label: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    await ensureUser();
    const r = await api<{ active: number; limit?: number; slots: Slot[] }>(`/me/saves/${slug}/slots`);
    setSlots(r.slots); setActive(r.active); setLimit(r.limit ?? 3);
  };
  useEffect(() => { if (open) void load().catch((e) => setMsg((e as Error).message)); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  async function choose(n: number) {
    const prev = active;
    setActive(n); // optimistic, so the radio follows the click at once
    try { await api(`/me/saves/${slug}/active`, { method: 'PUT', body: { slot: n } }); }
    catch (e) { setActive(prev); setMsg((e as Error).message); return; }
    setMsg(`Slot ${n} will load the next time you start ${title}.`);
  }
  async function rename(n: number, label: string) {
    await api(`/me/saves/${slug}/slots/${n}`, { method: 'PATCH', body: { label: label || null } });
    await load();
  }
  async function exportSaves() {
    const data = await api<unknown>(`/me/saves/${slug}/export`);
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = `joyloop-${slug}-saves.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMsg('Saves downloaded.');
  }
  async function importFile(f: File) {
    if (importTo === null) return;
    try {
      const file = JSON.parse(await f.text());
      await api(`/me/saves/${slug}/import`, { method: 'POST', body: { slot: importTo, file } });
      setMsg(`Restored into slot ${importTo}.`);
      await load();
    } catch (e) { setMsg(e instanceof SyntaxError ? 'That file is not a Joyloop save file.' : (e as Error).message); }
    setImportTo(null);
  }

  if (!open) return <button className="btn ghost small" onClick={() => setOpen(true)}>Save slots and backups</button>;
  return (
    <section className="card" aria-labelledby="slots-title">
      <h2 id="slots-title">Save slots</h2>
      <p className="small muted">Keep up to {limit === 6 ? 'six' : 'three'} separate saves for {title}. The selected slot loads when you start the game.{limit === 3 && slots?.some((s) => s.locked) ? ' Slots 4 to 6 are kept from your Premium time; you can download them, and they unlock again with Premium.' : ''}</p>
      {!slots && <div className="skeleton" style={{ height: 90 }} />}
      {slots && (
        <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0, gap: 8 }}>
          {slots.map((s) => (
            <li key={s.slot} className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <label className="row" style={{ gap: 8 }}>
                <input type="radio" name={`slot-${slug}`} checked={active === s.slot} disabled={s.locked} onChange={() => void choose(s.slot)} />
                <span><b>Slot {s.slot}</b>{s.locked ? ' 🔒 Premium' : ''}{s.label ? `: ${s.label}` : ''} <span className="small muted">{s.used ? `saved ${new Date(s.updatedAt!).toLocaleString()}` : 'empty'}</span></span>
              </label>
              <span className="row" style={{ gap: 6 }}>
                {s.used && !s.locked && editing?.slot !== s.slot && <button className="btn ghost small" onClick={() => setEditing({ slot: s.slot, label: s.label ?? '' })} aria-label={`Rename slot ${s.slot}`}>Rename</button>}
                {editing?.slot === s.slot && (
                  <form className="row" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); void rename(s.slot, editing.label.trim()); setEditing(null); }}>
                    <input aria-label={`Name for slot ${s.slot}`} maxLength={40} value={editing.label} onChange={(e) => setEditing({ slot: s.slot, label: e.target.value })} autoFocus />
                    <button className="btn small" type="submit">Save name</button>
                  </form>
                )}
                {!s.locked && <button className="btn ghost small" onClick={() => { setImportTo(s.slot); fileRef.current?.click(); }} aria-label={`Restore a file into slot ${s.slot}`}>Restore file</button>}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn secondary small" onClick={() => void exportSaves()}>Download my saves</button>
      </div>
      <input ref={fileRef} type="file" accept="application/json,.json" hidden aria-label="Save file to restore" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />
      {msg && <p className="small" role="status">{msg}</p>}
    </section>
  );
}
