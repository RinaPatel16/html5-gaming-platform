import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AZ } from '../AZ';

const valid = (l: string) => /^[a-z]$/.test(l) || l === '0-9';
export async function generateMetadata({ params }: { params: Promise<{ letter: string }> }): Promise<Metadata> {
  const l = (await params).letter.toLowerCase();
  return { title: `Games starting with ${l.toUpperCase()}`, alternates: { canonical: `/a-z/${l}` } };
}
export default async function Page({ params }: { params: Promise<{ letter: string }> }) {
  const l = (await params).letter.toLowerCase();
  if (!valid(l)) notFound();
  return <AZ letter={l} />;
}
