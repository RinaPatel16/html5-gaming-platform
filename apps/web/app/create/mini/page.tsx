import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MiniEditor } from './MiniEditor';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Mini game maker', description: 'Make a catch game or a quiz from a template.', alternates: await alt('/create/mini') };
}
export default function Page() { return <Suspense><MiniEditor /></Suspense>; }
