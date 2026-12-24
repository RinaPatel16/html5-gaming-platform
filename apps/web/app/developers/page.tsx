import type { Metadata } from 'next';
import { DevPortal } from './DevPortal';

export const metadata: Metadata = { title: 'Developer portal', description: 'Publish your HTML5 game: upload a build, run the automatic checks, get it reviewed and release it in stages.', alternates: { canonical: '/developers' }, robots: { index: false } };
export default function Page() { return <DevPortal />; }
