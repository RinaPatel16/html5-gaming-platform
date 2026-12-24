import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PAGES } from '@/lib/pages';
import { alt } from '@/lib/locale-server';

export const dynamicParams = false;
export function generateStaticParams() { return Object.keys(PAGES).map((page) => ({ page })); }

export async function generateMetadata({ params }: { params: Promise<{ page: string }> }): Promise<Metadata> {
  const p = PAGES[(await params).page];
  return p ? { title: p.title, description: p.description, alternates: await alt(`/${(await params).page}`) } : {};
}

export default async function InfoPage({ params }: { params: Promise<{ page: string }> }) {
  const p = PAGES[(await params).page];
  if (!p) notFound();
  return (
    <article className="prose">
      <h1>{p.title}</h1>
      {p.draft && <p className="notice warn">Draft: pending legal review before public launch.</p>}
      {p.sections.map(([h, b]) => <section key={h}><h2>{h}</h2><p>{b}</p></section>)}
    </article>
  );
}
