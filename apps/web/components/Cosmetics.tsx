'use client';
import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/client-api';

interface Item { id: string; kind: 'frame' | 'title' | 'badge'; name: string; description: string; source: string; style: string; owned: boolean }
interface Inv { items: Item[]; equipped: { frame: string | null; title: string | null } }
const KINDS = [['frame', 'Frames'], ['title', 'Titles'], ['badge', 'Badges']] as const;

/** Cosmetics (USR-016): earned frames, titles and badges. Nothing here is sold or random. */
export function Cosmetics({ avatar }: { avatar: string }) {
  const [inv, setInv] = useState<Inv | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { api<Inv>('/me/cosmetics').then(setInv).catch(() => setInv(null)); }, []);
  if (!inv) return null;
  const frame = inv.items.find((i) => i.id === inv.equipped.frame);
  const title = inv.items.find((i) => i.id === inv.equipped.title);
  async function wear(it: Item | null, kind: 'frame' | 'title') {
    try { setInv(await api<Inv>('/me/cosmetics', { method: 'PUT', body: { [kind]: it?.id ?? null } })); setMsg(it ? `Now wearing: ${it.name}` : `${kind === 'frame' ? 'Frame' : 'Title'} removed`); }
    catch (e) { setMsg((e as ApiError).message); }
  }
  return (
    <section className="card" aria-labelledby="cos-h">
      <h2 id="cos-h">Look and rewards</h2>
      <div className="row" style={{ gap: 12, alignItems: 'center' }}>
        <span className="avatar-frame" style={{ ['--frame' as string]: frame?.style || '#ffffff22' }} aria-hidden>{avatar}</span>
        <div><b data-testid="equipped-title">{title?.name ?? 'No title'}</b><div className="small muted">{frame ? frame.name : 'No frame'}</div></div>
      </div>
      {KINDS.map(([k, label]) => {
        const list = inv.items.filter((i) => i.kind === k);
        return (
          <div key={k} style={{ marginTop: 12 }}>
            <h3 className="small">{label} ({list.filter((i) => i.owned).length}/{list.length})</h3>
            <ul className="chips list">
              {list.map((i) => (
                <li key={i.id} className={`chip ${i.owned ? '' : 'muted'}`} title={i.description}>
                  {i.style && <span className="swatch" style={{ background: i.style }} aria-hidden />}{i.name}{!i.owned && <span className="small"> · {i.description}</span>}
                  {i.owned && k !== 'badge' && (inv.equipped[k] === i.id
                    ? <button className="btn ghost small" onClick={() => wear(null, k)} aria-label={`Take off ${i.name}`}>✓ Wearing</button>
                    : <button className="btn ghost small" onClick={() => wear(i, k)} aria-label={`Wear ${i.name}`}>Wear</button>)}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      <p className="small muted">Earn more by levelling up, from the season track, events and tournaments. Nothing here can be bought.</p>
      {msg && <p role="status" className="small">{msg}</p>}
    </section>
  );
}
