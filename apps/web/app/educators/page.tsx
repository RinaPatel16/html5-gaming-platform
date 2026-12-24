import type { Metadata } from 'next';
import { EducatorPortal } from './EducatorPortal';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'For educators', description: 'Run a Joyloop classroom: pick games, share a join code, and see plays and best scores. Learners need no account.', alternates: await alt('/educators') };
}
export default function Page() { return <EducatorPortal />; }
