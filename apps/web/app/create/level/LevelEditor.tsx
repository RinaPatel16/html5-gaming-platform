'use client';
import { useEffect, useState } from 'react';
import { useHydrated } from '@/lib/useHydrated';
import { useRouter, useSearchParams } from 'next/navigation';
import { api } from '@/lib/client-api';

const COLS = 8, MAX_ROWS = 8;
const CELLS = [
  { ch: '.', name: 'Empty', color: 'transparent' },
  { ch: '1', name: 'Brick', color: '#5f7cff' },
  { ch: '2', name: 'Tough brick (2 hits)', color: '#8a5cff' },
  { ch: '3', name: 'Very tough brick (3 hits)', color: '#c04cff' },
  { ch: 'P', name: 'Prism (worth 50)', color: 'linear-gradient(135deg,#ff7aa2,#ffd166,#8ef58a,#7cf3ff,#b69cff)' },
] as const;
const cellOf = (ch: string) => CELLS.find((c) => c.ch === ch)!;

/** Level editor for Prism Breaker (STU-011). The grid is saved as plain rows; the game checks it again when it loads. */
export function LevelEditor() {
  const id = useSearchParams().get('id');
  const router = useRouter();
  const [rows, setRows] = useState<string[]>(['11111111', '1.P..P.1', '22222222']);
  const [title, setTitle] = useState('');
  const [brush, setBrush] = useState<string>('1');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (!id) return;
    void api<{ title: string; config: { rows: string[] } }>(`/creations/${id}`).then((c) => { setTitle(c.title); setRows(c.config.rows); }).catch((e) => setMsg({ ok: false, text: (e as Error).message }));
  }, [id]);
  const paint = (r: number, c: number) => setRows((rs) => rs.map((row, i) => (i === r ? row.slice(0, c) + (row[c] === brush ? '.' : brush) + row.slice(c + 1) : row)));
  const save = async (share: boolean) => {
    setMsg(null);
    try {
      const body = { title, config: { rows }, share };
      const out = id ? await api<{ id: string; status: string }>(`/creations/${id}`, { method: 'PUT', body }) : await api<{ id: string; status: string }>('/creations', { method: 'POST', body: { kind: 'level', ...body } });
      router.push(`/creations/${out.id}?saved=${out.status}`);
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  };
  const bricks = rows.join('').replace(/\./g, '').length;
  const hydrated = useHydrated();
  return (
    <fieldset className="stack" disabled={!hydrated} aria-busy={!hydrated} style={{ maxWidth: 640, border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <h1>{id ? 'Edit your level' : 'Make a Prism Breaker level'}</h1>
      <p className="muted">Pick a brick, then click or tap the grid to place it. Click a brick again to clear it. Up to {MAX_ROWS} rows and 12 prisms.</p>
      <div className="field"><label htmlFor="lvl-title">Level name</label><input id="lvl-title" required minLength={3} maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} /></div>
      <fieldset className="row" style={{ border: 0, padding: 0, flexWrap: 'wrap' }}>
        <legend className="small">Brick to place</legend>
        {CELLS.map((c) => (
          <label key={c.ch} className={`chip ${brush === c.ch ? 'active' : ''}`}>
            <input type="radio" name="brush" value={c.ch} checked={brush === c.ch} onChange={() => setBrush(c.ch)} className="sr-only" />
            <span aria-hidden style={{ display: 'inline-block', width: 14, height: 10, borderRadius: 3, background: c.color, border: '1px solid #ffffff55', marginRight: 6 }} />{c.name}
          </label>
        ))}
      </fieldset>
      <div role="grid" aria-label="Level layout" style={{ display: 'grid', gridTemplateColumns: `repeat(${COLS}, 1fr)`, gap: 4, background: '#0d0b1e', padding: 8, borderRadius: 10 }}>
        {rows.map((row, r) => (
          <div role="row" key={r} style={{ display: 'contents' }}>
            {[...row].map((ch, c) => (
              <button key={c} type="button" role="gridcell" onClick={() => paint(r, c)}
                style={{ height: 28, borderRadius: 6, border: ch === '.' ? '1px dashed #ffffff33' : 0, background: cellOf(ch).color, color: '#fff', fontWeight: 700, cursor: 'pointer' }}>
                <span className="sr-only">{`Row ${r + 1}, column ${c + 1}: ${cellOf(ch).name}`}</span>{ch === '2' || ch === '3' ? <span aria-hidden>{ch}</span> : null}
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="row">
        <button type="button" className="btn ghost small" disabled={rows.length >= MAX_ROWS} onClick={() => setRows([...rows, '........'])}>Add a row</button>
        <button type="button" className="btn ghost small" disabled={rows.length <= 1} onClick={() => setRows(rows.slice(0, -1))}>Remove the last row</button>
        <span className="small muted">{bricks} bricks</span>
      </div>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      <div className="row">
        <button className="btn" onClick={() => void save(false)}>Save and play</button>
        <button className="btn ghost" onClick={() => void save(true)}>Save and share</button>
      </div>
      <p className="small muted">Sharing sends your level to a moderator. Players under 16 can make and play levels but not share them.</p>
    </fieldset>
  );
}
