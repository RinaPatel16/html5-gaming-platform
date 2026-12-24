import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getJson, NotFoundError } from '@/lib/server-api';
import { alt, getLocale } from '@/lib/locale-server';

interface CmsPage { slug: string; locale: string; title: string; meta_description: string; body: string; noindex: boolean; updated_at: string }

async function load(slug: string): Promise<CmsPage | null> {
  if (!/^[a-z0-9-]{1,40}$/.test(slug)) return null;
  try { return await getJson<CmsPage>(`/pages/${slug}?locale=${await getLocale()}`, 60); } catch (e) { if (e instanceof NotFoundError) return null; throw e; }
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const slug = (await params).slug;
  const p = await load(slug);
  return p ? { title: p.title, description: p.meta_description || undefined, alternates: await alt(`/info/${slug}`), robots: p.noindex ? { index: false } : undefined } : { title: 'Page not found' };
}

/**
 * Pages staff write in the admin CMS (ADM-013). The body is plain text: blank lines start paragraphs, lines starting
 * with "## " are headings and "- " are list items. No HTML is ever rendered from it.
 */
export default async function CmsPageView({ params }: { params: Promise<{ slug: string }> }) {
  const p = await load((await params).slug);
  if (!p) notFound();
  const blocks = p.body.replace(/\r/g, '').split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  return (
    <article className="prose" lang={p.locale}>
      <h1>{p.title}</h1>
      {blocks.map((b, i) => {
        if (b.startsWith('## ')) return <h2 key={i}>{b.slice(3)}</h2>;
        const lines = b.split('\n');
        if (lines.every((l) => l.startsWith('- '))) return <ul key={i}>{lines.map((l, j) => <li key={j}>{l.slice(2)}</li>)}</ul>;
        return <p key={i}>{b}</p>;
      })}
      <p className="small muted">Updated {new Date(p.updated_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</p>
    </article>
  );
}
