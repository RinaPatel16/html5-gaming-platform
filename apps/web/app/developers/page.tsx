import type { Metadata } from 'next';
import { DevPortal } from './DevPortal';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Developer portal', description: 'Publish your HTML5 game: upload a build, run the automatic checks, get it reviewed and release it in stages.', alternates: await alt('/developers'), robots: { index: false } };
}
export default function Page() { return <DevPortal />; }
