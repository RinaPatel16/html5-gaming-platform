import type { Metadata } from 'next';
import { CreationPlay } from './CreationPlay';

export const metadata: Metadata = { title: 'Player creation', robots: { index: false } };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CreationPlay id={id} />;
}
