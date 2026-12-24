import type { Metadata } from 'next';
import { ForumsHome } from './ForumsHome';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Community forums', description: 'Talk games, share tips and give feedback. Moderated, with a code of conduct.', alternates: await alt('/forums') };
}
export default function Page() { return <ForumsHome />; }
