'use client';
import { useEffect, useState } from 'react';
import { useHydrated } from '@/lib/useHydrated';
import { useRouter, useSearchParams } from 'next/navigation';
import { api } from '@/lib/client-api';

const SHAPES = ['star', 'heart', 'circle', 'square', 'leaf', 'drop'];
const THEMES = ['night', 'forest', 'ocean', 'sunset', 'candy'];
interface Q { q: string; answers: string[]; correct: number }
type Cfg = { template: 'catch'; theme: string; good: string; bad: string; speed: number; seconds: number } | { template: 'quiz'; theme: string; secondsPerQuestion: number; questions: Q[] };
const CATCH: Cfg = { template: 'catch', theme: 'night', good: 'star', bad: 'drop', speed: 3, seconds: 30 };
const QUIZ: Cfg = { template: 'quiz', theme: 'forest', secondsPerQuestion: 15, questions: [{ q: '', answers: ['', ''], correct: 0 }] };
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** Instant mini game creator (STU-013): settings for fixed templates. No code is written or uploaded. */
export function MiniEditor() {
  const id = useSearchParams().get('id');
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [cfg, setCfg] = useState<Cfg>(CATCH);
  const [msg, setMsg] = useState<string>('');
  useEffect(() => {
    if (!id) return;
    void api<{ title: string; config: Cfg }>(`/creations/${id}`).then((c) => { setTitle(c.title); setCfg(c.config); }).catch((e) => setMsg((e as Error).message));
  }, [id]);
  const save = async (share: boolean) => {
    setMsg('');
    try {
      const body = { title, config: cfg, share };
      const out = id ? await api<{ id: string; status: string }>(`/creations/${id}`, { method: 'PUT', body }) : await api<{ id: string; status: string }>('/creations', { method: 'POST', body: { kind: 'mini', ...body } });
      router.push(`/creations/${out.id}?saved=${out.status}`);
    } catch (e) { setMsg((e as Error).message); }
  };
  const setQ = (i: number, q: Partial<Q>) => cfg.template === 'quiz' && setCfg({ ...cfg, questions: cfg.questions.map((x, j) => (j === i ? { ...x, ...q } : x)) });
  const hydrated = useHydrated();
  return (
    <fieldset className="stack" disabled={!hydrated} aria-busy={!hydrated} style={{ maxWidth: 640, border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <h1>{id ? 'Edit your mini game' : 'Make a mini game'}</h1>
      <div className="field"><label htmlFor="mini-title">Name</label><input id="mini-title" required minLength={3} maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} /></div>
      <fieldset className="row" style={{ border: 0, padding: 0 }} disabled={!!id}>
        <legend className="small">Template</legend>
        <label className="row"><input type="radio" name="tpl" checked={cfg.template === 'catch'} onChange={() => setCfg(CATCH)} /> Catch: catch the good shapes, dodge the bad ones</label>
        <label className="row"><input type="radio" name="tpl" checked={cfg.template === 'quiz'} onChange={() => setCfg(QUIZ)} /> Quiz: your own questions</label>
      </fieldset>
      <div className="field"><label htmlFor="mini-theme">Theme</label><select id="mini-theme" value={cfg.theme} onChange={(e) => setCfg({ ...cfg, theme: e.target.value })}>{THEMES.map((t) => <option key={t} value={t}>{cap(t)}</option>)}</select></div>
      {cfg.template === 'catch' ? <>
        <div className="row">
          <div className="field"><label htmlFor="mini-good">Shape to catch</label><select id="mini-good" value={cfg.good} onChange={(e) => setCfg({ ...cfg, good: e.target.value })}>{SHAPES.map((s) => <option key={s} value={s}>{cap(s)}</option>)}</select></div>
          <div className="field"><label htmlFor="mini-bad">Shape to avoid</label><select id="mini-bad" value={cfg.bad} onChange={(e) => setCfg({ ...cfg, bad: e.target.value })}>{SHAPES.map((s) => <option key={s} value={s}>{cap(s)}</option>)}</select></div>
        </div>
        <div className="field"><label htmlFor="mini-speed">Speed: {cfg.speed} of 5</label><input id="mini-speed" type="range" min={1} max={5} value={cfg.speed} onChange={(e) => setCfg({ ...cfg, speed: Number(e.target.value) })} /></div>
        <div className="field"><label htmlFor="mini-secs">Round length (seconds)</label><input id="mini-secs" type="number" min={15} max={90} value={cfg.seconds} onChange={(e) => setCfg({ ...cfg, seconds: Number(e.target.value) })} /></div>
      </> : <>
        <div className="field"><label htmlFor="mini-qsecs">Seconds per question</label><input id="mini-qsecs" type="number" min={5} max={30} value={cfg.secondsPerQuestion} onChange={(e) => setCfg({ ...cfg, secondsPerQuestion: Number(e.target.value) })} /></div>
        {cfg.questions.map((q, i) => (
          <fieldset key={i} className="card stack">
            <legend>Question {i + 1}</legend>
            <div className="field"><label htmlFor={`q${i}`}>Question</label><input id={`q${i}`} maxLength={120} value={q.q} onChange={(e) => setQ(i, { q: e.target.value })} /></div>
            {q.answers.map((a, j) => (
              <div key={j} className="row">
                <input type="radio" name={`correct${i}`} aria-label={`Answer ${j + 1} is correct`} checked={q.correct === j} onChange={() => setQ(i, { correct: j })} />
                <input aria-label={`Question ${i + 1}, answer ${j + 1}`} maxLength={60} value={a} onChange={(e) => setQ(i, { answers: q.answers.map((x, k) => (k === j ? e.target.value : x)) })} />
              </div>
            ))}
            <div className="row">
              <button type="button" className="btn ghost small" disabled={q.answers.length >= 4} onClick={() => setQ(i, { answers: [...q.answers, ''] })}>Add an answer</button>
              <button type="button" className="btn ghost small" disabled={cfg.questions.length <= 1} onClick={() => cfg.template === 'quiz' && setCfg({ ...cfg, questions: cfg.questions.filter((_, k) => k !== i) })}>Remove question</button>
            </div>
            <p className="small muted">Pick the circle next to the right answer.</p>
          </fieldset>
        ))}
        <button type="button" className="btn ghost small" disabled={cfg.questions.length >= 15} onClick={() => cfg.template === 'quiz' && setCfg({ ...cfg, questions: [...cfg.questions, { q: '', answers: ['', ''], correct: 0 }] })}>Add a question</button>
      </>}
      {msg && <p className="error-text" role="alert">{msg}</p>}
      <div className="row">
        <button className="btn" onClick={() => void save(false)}>Save and play</button>
        <button className="btn ghost" onClick={() => void save(true)}>Save and share</button>
      </div>
      <p className="small muted">Sharing sends your mini game to a moderator. Please don&apos;t include names, contact details or anything personal.</p>
    </fieldset>
  );
}
