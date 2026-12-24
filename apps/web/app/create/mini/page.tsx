import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MiniEditor } from './MiniEditor';

export const metadata: Metadata = { title: 'Mini game maker', description: 'Make a catch game or a quiz from a template.', alternates: { canonical: '/create/mini' } };
export default function Page() { return <Suspense><MiniEditor /></Suspense>; }
