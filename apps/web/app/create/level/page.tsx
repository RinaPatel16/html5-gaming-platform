import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LevelEditor } from './LevelEditor';

export const metadata: Metadata = { title: 'Level editor', description: 'Design your own Prism Breaker level.', alternates: { canonical: '/create/level' } };
export default function Page() { return <Suspense><LevelEditor /></Suspense>; }
