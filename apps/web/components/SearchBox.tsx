'use client';
import { track } from '@/lib/analytics';
import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/client-api';
import { useHydrated } from '@/lib/useHydrated';
import { useT } from './LocaleProvider';

interface Suggest { games: { slug: string; title: string }[]; categories: { slug: string; name: string }[]; tags: string[] }
type Option = { label: string; href: string; group: string };

const RECENT_KEY = 'h5recentSearches';

/** Accessible combobox with typo-tolerant suggestions and recent searches (stored on this device only). */
export function SearchBox() {
  const t = useT();
  const ready = useHydrated(); // text typed before React runs would be wiped
  const router = useRouter();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<Option[]>([]);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const timer = useRef<number>(0);

  useEffect(() => {
    window.clearTimeout(timer.current);
    if (!q.trim()) {
      const recent: string[] = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
      setOptions(recent.map((r) => ({ label: r, href: `/search?q=${encodeURIComponent(r)}`, group: 'Recent searches' })));
      return;
    }
    timer.current = window.setTimeout(async () => {
      try {
        const s = await api<Suggest>(`/search/suggest?q=${encodeURIComponent(q.trim())}`);
        track('search', { results: s.games.length + s.categories.length + s.tags.length, length: Math.min(80, q.trim().length) }); // never the search text
        setOptions([
          ...s.games.map((g) => ({ label: g.title, href: `/game/${g.slug}`, group: 'Games' })),
          ...s.categories.map((c) => ({ label: c.name, href: `/category/${c.slug}`, group: 'Categories' })),
          ...s.tags.map((t) => ({ label: `#${t}`, href: `/search?q=${encodeURIComponent(t)}`, group: 'Tags' })),
        ]);
        setActive(-1);
      } catch { setOptions([]); }
    }, 150);
  }, [q]);

  function go(href: string) {
    setOpen(false);
    router.push(href);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (active >= 0 && options[active]) return go(options[active].href);
    const term = q.trim();
    if (!term) return;
    const recent: string[] = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    localStorage.setItem(RECENT_KEY, JSON.stringify([term, ...recent.filter((r) => r !== term)].slice(0, 6)));
    go(`/search?q=${encodeURIComponent(term)}`);
  }

  function onKey(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((a) => Math.min(options.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(-1, a - 1)); }
    else if (e.key === 'Escape') setOpen(false);
  }

  let lastGroup = '';
  return (
    <form className="search" role="search" onSubmit={submit} action="/search">
      <span className="glass" aria-hidden>🔍</span>
      <label htmlFor="site-search" className="sr-only">{t('search.label')}</label>
      <input
        id="site-search" name="q" type="search" placeholder={t('search.placeholder')} autoComplete="off" readOnly={!ready}
        value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)} onKeyDown={onKey}
        role="combobox" aria-expanded={open && options.length > 0} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
      />
      {open && options.length > 0 && (
        <ul className="suggest" id={listId} role="listbox">
          {options.map((o, i) => {
            const header = o.group !== lastGroup ? (lastGroup = o.group) : null;
            return (
              <li key={o.href + i} role="presentation">
                {header && <div className="group" aria-hidden>{header}</div>}
                <a id={`${listId}-${i}`} role="option" aria-selected={i === active} href={o.href} onMouseDown={(e) => { e.preventDefault(); go(o.href); }}>{o.label}</a>
              </li>
            );
          })}
        </ul>
      )}
    </form>
  );
}
