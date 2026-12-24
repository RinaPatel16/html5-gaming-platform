'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Item { slug: string; title: string; runs: number; best: number; players: number; percentile: number | null; stage: string; nextStage: string | null; nextScore: number | null; trend: 'up' | 'down' | 'steady' | 'new' }
const TREND = { up: '📈 Getting better', down: '📉 A bit lower lately', steady: '➡️ Steady', new: '🌱 Just starting' };

/** INN-003 Skill Journey: your stage in each game you play, from verified scores only, and what the next stage needs. */
export function Journey() {
  const [items, setItems] = useState<Item[] | null>(null);
  useEffect(() => { api<{ items: Item[] }>('/me/skill-journey').then((r) => setItems(r.items)).catch(() => setItems([])); }, []);
  return (
    <div className="stack" data-testid="skill-journey">
      <h1>Skill journey</h1>
      <p>For each game you have played at least three times, your best checked score is compared with every player&apos;s best. Stages: Starter, Improver (top 75%), Skilled (top half), Expert (top 25%), Master (top 10%).</p>
      {items === null ? <p>Loading…</p> : items.length === 0 ? <p className="muted">Play a game three times to start your journey. <Link href="/games">Find a game</Link></p> : (
        <table className="table"><thead><tr><th scope="col">Game</th><th scope="col">Stage</th><th scope="col">Best</th><th scope="col">Next step</th><th scope="col">Lately</th></tr></thead>
          <tbody>{items.map((i) => <tr key={i.slug}><td><Link href={`/game/${i.slug}`}>{i.title}</Link></td><td><b>{i.stage}</b>{i.percentile !== null && i.players >= 5 ? <span className="small muted"> (better than {i.percentile}% of {i.players - 1} players)</span> : null}</td>
            <td>{i.best}</td><td>{i.nextStage && i.nextScore ? `${i.nextStage}: score ${i.nextScore}` : i.stage === 'Master' ? 'Top stage' : '–'}</td><td>{TREND[i.trend]}</td></tr>)}</tbody></table>
      )}
    </div>
  );
}
