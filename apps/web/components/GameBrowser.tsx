import Link from 'next/link';
import { getJson } from '@/lib/server-api';
import type { GameCard } from '@/lib/types';
import { GameGrid } from './GameCard';

export type Search = Record<string, string | string[] | undefined>;
const ALLOWED = ['q', 'category', 'letter', 'mood', 'maxMinutes', 'device', 'orientation', 'input', 'accessibility', 'difficulty', 'sort', 'offset', 'releasedAfter', 'releasedBefore', 'ageMax', 'players', 'series'];
const PAGE = 24;

const FILTERS: { key: string; label: string; options: [string, string][] }[] = [
  { key: 'maxMinutes', label: 'Time', options: [['', 'Any length'], ['1', '≤ 1 min'], ['3', '≤ 3 min'], ['5', '≤ 5 min'], ['15', '≤ 15 min']] },
  { key: 'mood', label: 'Mood', options: [['', 'Any mood'], ['relax', 'Relax'], ['focus', 'Focus'], ['brain', 'Brain'], ['excitement', 'Excitement'], ['competition', 'Competition'], ['family', 'Family']] },
  { key: 'device', label: 'Device', options: [['', 'Any device'], ['mobile', 'Phone'], ['tablet', 'Tablet'], ['desktop', 'Desktop']] },
  { key: 'orientation', label: 'Orientation', options: [['', 'Any orientation'], ['portrait', 'Portrait'], ['landscape', 'Landscape']] },
  { key: 'input', label: 'Controls', options: [['', 'Any controls'], ['touch', 'Touch'], ['keyboard', 'Keyboard'], ['mouse', 'Mouse'], ['gamepad', 'Gamepad']] },
  { key: 'accessibility', label: 'Accessibility', options: [['', 'Any'], ['keyboard-only', 'Keyboard only'], ['one-hand', 'One hand'], ['no-time-pressure', 'No time pressure'], ['reduced-motion', 'Reduced motion'], ['colour-friendly', 'Colour friendly'], ['screen-reader-friendly', 'Screen-reader friendly']] },
  { key: 'difficulty', label: 'Difficulty', options: [['', 'Any difficulty'], ['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']] },
  { key: 'ageMax', label: 'Age', options: [['', 'Any age'], ['7', 'Suitable for 7+'], ['12', 'Suitable for 12+'], ['16', 'Suitable for 16+']] },
  { key: 'players', label: 'Players', options: [['', 'Any players'], ['single', 'Single player'], ['multi', 'Multiplayer']] },
  { key: 'sort', label: 'Sort', options: [['relevance', 'Best match'], ['popular', 'Most played this week'], ['rating', 'Best rated'], ['newest', 'Newest'], ['title', 'A–Z']] },
];

export function toQuery(sp: Search, fixed: Record<string, string> = {}): URLSearchParams {
  const q = new URLSearchParams();
  for (const k of ALLOWED) {
    const v = sp[k];
    const s = Array.isArray(v) ? v[0] : v;
    if (s) q.set(k, s.slice(0, 80));
  }
  for (const [k, v] of Object.entries(fixed)) q.set(k, v);
  return q;
}

/** Server-rendered, crawlable game listing with GET-form filters (works without JavaScript). */
export async function GameBrowser({ searchParams, fixed = {}, basePath }: { searchParams: Search; fixed?: Record<string, string>; basePath: string }) {
  const q = toQuery(searchParams, fixed);
  q.set('limit', String(PAGE));
  let data: { items: GameCard[]; total: number } = { items: [], total: 0 };
  let error = false;
  try { data = await getJson(`/games?${q}`); } catch { error = true; }
  const offset = Number(q.get('offset') ?? 0);
  const active = FILTERS.some((f) => f.key !== 'sort' && q.get(f.key));
  const pageHref = (o: number) => { const n = toQuery(searchParams); n.set('offset', String(o)); return `${basePath}?${n}`; };
  return (
    <div className="stack">
      <form method="get" action={basePath} className="row" aria-label="Filter games">
        {searchParams.q && <input type="hidden" name="q" value={String(searchParams.q)} />}
        {FILTERS.map((f) => (
          <label key={f.key} className="small">
            <span className="sr-only">{f.label}</span>
            <select name={f.key} defaultValue={q.get(f.key) ?? f.options[0]![0]} aria-label={f.label}>
              {f.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
        ))}
        <button className="btn small" type="submit">Apply</button>
        {active && <Link className="btn ghost small" href={basePath + (searchParams.q ? `?q=${encodeURIComponent(String(searchParams.q))}` : '')}>Clear filters</Link>}
      </form>
      {error ? (
        <div className="notice warn" role="alert">Games couldn&apos;t be loaded. Please try again shortly.</div>
      ) : (
        <>
          <p className="muted small" aria-live="polite">{data.total} game{data.total === 1 ? '' : 's'}</p>
          <GameGrid games={data.items} empty={<>No games match these filters. <Link href={basePath}>Clear filters</Link> or try <Link href="/surprise">Surprise me</Link>.</>} />
          {data.total > PAGE && (
            <nav className="row" aria-label="Pagination">
              {offset > 0 && <Link className="btn secondary small" href={pageHref(Math.max(0, offset - PAGE))}>← Previous</Link>}
              <span className="small muted">Page {Math.floor(offset / PAGE) + 1} of {Math.ceil(data.total / PAGE)}</span>
              {offset + PAGE < data.total && <Link className="btn secondary small" href={pageHref(offset + PAGE)}>Next →</Link>}
            </nav>
          )}
        </>
      )}
    </div>
  );
}
