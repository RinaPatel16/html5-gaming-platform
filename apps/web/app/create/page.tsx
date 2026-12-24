import type { Metadata } from 'next';
import Link from 'next/link';
import { MyCreations } from './MyCreations';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Create', description: 'Make your own Prism Breaker levels and mini games from templates, play them, and share them once a moderator has checked them.', alternates: await alt('/create') };
}

export default function Page() {
  return (
    <div className="stack">
      <h1>Create</h1>
      <p className="muted">Make something, play it straight away, and share it if you like. Shared creations are checked by a moderator before anyone else can see them. Player-made games are never ranked and give no rewards.</p>
      <div className="grid">
        <section className="card stack" aria-labelledby="c-level"><h2 id="c-level">Prism Breaker level</h2><p>Lay out your own brick wall on an 8 by 8 grid: normal, tough and prism bricks.</p><Link className="btn" href="/create/level">Open the level editor</Link></section>
        <section className="card stack" aria-labelledby="c-mini"><h2 id="c-mini">Mini game</h2><p>Pick a template, a theme and a few settings: a catch game or a quiz with your own questions.</p><Link className="btn" href="/create/mini">Make a mini game</Link></section>
      </div>
      <p><Link href="/creations">Play what other players made</Link></p>
      <MyCreations />
    </div>
  );
}
