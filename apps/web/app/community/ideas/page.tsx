import type { Metadata } from 'next';
import { CommunityHub } from '../CommunityHub';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Feature ideas', alternates: await alt('/community') };
}
export default function Page() { return <CommunityHub />; }
