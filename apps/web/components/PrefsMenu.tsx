'use client';
import { useEffect, useRef, useState } from 'react';

export interface Prefs { theme: 'system' | 'light' | 'dark'; lite: boolean; reducedMotion: boolean; largeText: boolean; muted: boolean }
const DEFAULTS: Prefs = { theme: 'system', lite: false, reducedMotion: false, largeText: false, muted: false };

export function readPrefs(): Prefs {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('h5prefs') ?? '{}') }; } catch { return DEFAULTS; }
}

export function applyPrefs(p: Prefs) {
  const d = document.documentElement;
  if (p.theme === 'system') delete d.dataset.theme; else d.dataset.theme = p.theme;
  if (p.lite) d.dataset.lite = 'on'; else delete d.dataset.lite;
  if (p.reducedMotion) d.dataset.motion = 'reduced'; else delete d.dataset.motion;
  if (p.largeText) d.dataset.text = 'large'; else delete d.dataset.text;
  localStorage.setItem('h5prefs', JSON.stringify(p));
  window.dispatchEvent(new CustomEvent('h5:prefs', { detail: p }));
}

/** Theme, Lite Mode, reduced motion and large text. Saved on this device (no account needed). */
export function PrefsMenu() {
  const [open, setOpen] = useState(false);
  const [p, setP] = useState<Prefs>(DEFAULTS);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { setP(readPrefs()); }, []);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  const set = (patch: Partial<Prefs>) => { const n = { ...p, ...patch }; setP(n); applyPrefs(n); };
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button className="icon-btn" aria-label="Display and accessibility settings" aria-expanded={open} onClick={() => setOpen(!open)}>⚙️</button>
      {open && (
        <div className="card" role="dialog" aria-label="Settings" style={{ position: 'absolute', right: 0, top: 52, width: 290, zIndex: 70, padding: 16 }}>
          <fieldset style={{ border: 0, padding: 0, margin: '0 0 12px' }}>
            <legend style={{ fontWeight: 800, marginBottom: 6 }}>Theme</legend>
            <div className="chips">
              {(['system', 'light', 'dark'] as const).map((t) => (
                <button key={t} className={`chip ${p.theme === t ? 'active' : ''}`} aria-pressed={p.theme === t} onClick={() => set({ theme: t })}>{t[0]!.toUpperCase() + t.slice(1)}</button>
              ))}
            </div>
          </fieldset>
          {([
            ['lite', 'Lite Mode', 'Fewer effects and lighter pages for slow connections'],
            ['reducedMotion', 'Reduce motion', 'Turns off animations here and asks games to calm down'],
            ['largeText', 'Larger text', 'Increases text size across the site'],
            ['muted', 'Start games muted', 'Games begin with sound off'],
          ] as const).map(([k, label, hint]) => (
            <label key={k} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginBottom: 10, fontWeight: 600 }}>
              <input type="checkbox" checked={p[k]} onChange={(e) => set({ [k]: e.target.checked } as Partial<Prefs>)} style={{ minHeight: 20, width: 20, height: 20 }} />
              <span>{label}<br /><span className="small muted" style={{ fontWeight: 400 }}>{hint}</span></span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
