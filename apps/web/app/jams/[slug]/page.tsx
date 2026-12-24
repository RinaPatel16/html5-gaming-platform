import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getJson, NotFoundError } from '@/lib/server-api';
import type { GameCard } from '@/lib/types';
import { JamEntries } from './JamEntries';
import { alt } from '@/lib/locale-server';

export const dynamic = 'force-dynamic';
export interface Jam { slug: string; title: string; theme: string; description: string; rules: string; submitFrom: string; submitUntil: string; voteUntil: string; phase: string; minVotes: number; prizes: string; entries: { entryId: string; game: GameCard; votes?: number; score?: number | null }[] }
async function load(slug: string) { try { return await getJson<Jam>(`/jams/${encodeURIComponent(slug)}`, 0); } catch (e) { if (e instanceof NotFoundError) notFound(); throw e; } }
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const j = await load((await params).slug);
  return { title: `${j.title} (game jam)`, description: `Theme: ${j.theme}. ${j.description}`.slice(0, 160), alternates: await alt(`/jams/${j.slug}`) };
}
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const j = await load((await params).slug);
  const d = (s: string) => new Date(s).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC';
  return (
    <div className="stack">
      <h1>{j.title}</h1>
      <p><strong>Theme:</strong> {j.theme}</p>
      {j.description && <p>{j.description}</p>}
      <p className="small muted">Entries {d(j.submitFrom)} to {d(j.submitUntil)} · Voting until {d(j.voteUntil)}</p>
      {j.rules && <details><summary>Rules</summary><p style={{ whiteSpace: 'pre-wrap' }}>{j.rules}</p></details>}
      <p className="small">{j.prizes}</p>
      <JamEntries jam={j} />
    </div>
  );
}
