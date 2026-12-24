import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getJson, NotFoundError } from '@/lib/server-api';
import { GameBrowser, type Search } from '@/components/GameBrowser';
import { alt } from '@/lib/locale-server';

type Cat = { slug: string; name: string; description: string };
async function load(slug: string): Promise<Cat | null> {
  try { return await getJson<Cat>(`/categories/${encodeURIComponent(slug)}`, 300); } catch (e) { if (e instanceof NotFoundError) return null; throw e; }
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const c = await load((await params).slug);
  if (!c) return { title: 'Category not found' };
  return { title: `${c.name} games`, description: `${c.description} Play free ${c.name.toLowerCase()} games online.`, alternates: await alt(`/category/${c.slug}`) };
}

export default async function CategoryPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Search> }) {
  const c = await load((await params).slug);
  if (!c) notFound();
  return (
    <>
      <nav aria-label="Breadcrumb" className="small muted"><a href="/">Home</a> › <a href="/categories">Categories</a> › {c.name}</nav>
      <h1>{c.name} games</h1>
      <p className="muted">{c.description}</p>
      <GameBrowser searchParams={await searchParams} fixed={{ category: c.slug }} basePath={`/category/${c.slug}`} />
    </>
  );
}
