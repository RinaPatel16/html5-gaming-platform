'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Item { id: string; kind: 'trivia' | 'fact'; body: string; choices: string[] | null; source: string | null }
interface Content { day: string; trivia: Item | null; fact: Item | null; reaction: { game: string; path: string }; gameOfTheDay: { game: { slug: string; title: string }; why: string } | null }

/** Daily trivia, a fact and the reaction test (DIS-028). Answers are checked by the server; there are no rewards. */
export function DailyExtras() {
  const [c, setC] = useState<Content | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [result, setResult] = useState<{ correct: boolean; answer: number; explanation: string | null } | null>(null);
  useEffect(() => { api<Content>('/daily/content').then(setC).catch(() => setC(null)); }, []);
  if (!c) return null;
  const answer = async (i: number) => {
    if (!c.trivia || result) return;
    setPicked(i);
    setResult(await api(`/daily/trivia/${c.trivia.id}/answer`, { method: 'POST', body: { choice: i } }));
  };
  return (
    <div className="grid-cards" style={{ marginBottom: 20 }}>
      {c.trivia && c.trivia.choices && (
        <section className="card" aria-labelledby="trivia-h">
          <h2 id="trivia-h">Daily trivia</h2>
          <p>{c.trivia.body}</p>
          <div className="row" role="group" aria-label="Answers">
            {c.trivia.choices.map((ch, i) => (
              <button key={i} className={`btn small ${result && i === result.answer ? '' : 'secondary'}`} aria-pressed={picked === i} disabled={!!result} onClick={() => void answer(i)}>{ch}</button>
            ))}
          </div>
          {result && <p role="status" className="notice">{result.correct ? '✅ Right!' : `❌ Not quite. The answer is ${c.trivia.choices[result.answer]}.`} {result.explanation}</p>}
        </section>
      )}
      {c.fact && (
        <section className="card" aria-labelledby="fact-h">
          <h2 id="fact-h">Did you know?</h2>
          <p>{c.fact.body}</p>
          {c.fact.source && <p className="muted small">Source: {c.fact.source}</p>}
        </section>
      )}
      <section className="card" aria-labelledby="react-h">
        <h2 id="react-h">Daily reaction test</h2>
        <p>Same signals for everyone today. How fast are you?</p>
        <Link className="btn small" href={c.reaction.path}>Take the test</Link>
        {c.gameOfTheDay && <p className="small" style={{ marginTop: 12 }}>🌟 Game of the Day: <Link href={`/game/${c.gameOfTheDay.game.slug}`}>{c.gameOfTheDay.game.title}</Link></p>}
      </section>
    </div>
  );
}
