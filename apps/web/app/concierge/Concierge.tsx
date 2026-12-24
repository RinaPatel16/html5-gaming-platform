'use client';
import { useState } from 'react';
import { api } from '@/lib/client-api';
import { GameCard } from '@/components/GameCard';
import type { GameCard as Game } from '@/lib/types';

interface Answer { abstained: boolean; reply: string; games: (Game & { why: string })[]; understood: { label: string; from: string }[]; dropped?: string[] }
const EXAMPLES = ['A relaxing 5 minute puzzle', 'Quick word games for my phone', 'Something two players can play', 'Easy games for kids'];

/**
 * INN-001 Play Concierge. It reads the request with the same transparent rules as search, answers only with games that
 * are in the catalogue, says which words it used, and says so when it isn't sure instead of guessing. It is not a
 * chatbot and sends nothing to an AI service.
 */
export function Concierge() {
  const [msg, setMsg] = useState('');
  const [log, setLog] = useState<{ q: string; a: Answer }[]>([]);
  const [busy, setBusy] = useState(false);
  async function ask(q: string) {
    if (!q.trim()) return;
    setBusy(true);
    try { const a = await api<Answer>('/concierge', { method: 'POST', body: { message: q } }); setLog((l) => [{ q, a }, ...l].slice(0, 10)); setMsg(''); }
    catch (e) { setLog((l) => [{ q, a: { abstained: true, reply: (e as Error).message, games: [], understood: [] } }, ...l]); }
    finally { setBusy(false); }
  }
  return (
    <div className="stack" data-testid="concierge">
      <h1>Play Concierge</h1>
      <p>Tell it how long you have, your mood, your device or the kind of game. It only suggests games that are really on Joyloop and shows why. It runs on simple rules, not an AI model.</p>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void ask(msg); }}>
        <label className="sr-only" htmlFor="concierge-q">What do you feel like playing?</label>
        <input id="concierge-q" style={{ flex: 1, minWidth: 220 }} placeholder="A relaxing 5 minute puzzle" value={msg} onChange={(e) => setMsg(e.target.value)} maxLength={200} />
        <button className="btn" disabled={busy}>Ask</button>
      </form>
      <div className="row">{EXAMPLES.map((x) => <button key={x} type="button" className="chip" onClick={() => ask(x)}>{x}</button>)}</div>
      <div aria-live="polite" className="stack">
        {log.map(({ q, a }, i) => (
          <section key={log.length - i} className="card stack" aria-label={`Answer to ${q}`}>
            <p className="small muted" style={{ margin: 0 }}>You asked: “{q}”</p>
            <p style={{ margin: 0 }} data-testid="concierge-reply">{a.reply}</p>
            {a.understood.length > 0 && <p className="small" style={{ margin: 0 }}>Read as: {a.understood.map((u) => `${u.label} (from “${u.from}”)`).join(' · ')}</p>}
            {a.games.length > 0 && <div className="grid">{a.games.map((g) => <div key={g.slug} className="stack" style={{ gap: 4 }}><GameCard game={g} /><span className="small muted">Why: {g.why}</span></div>)}</div>}
          </section>
        ))}
      </div>
    </div>
  );
}
