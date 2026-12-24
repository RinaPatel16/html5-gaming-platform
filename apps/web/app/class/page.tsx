import type { Metadata } from 'next';
import { JoinClass } from './JoinClass';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Join a class', description: 'Join your class on Joyloop with the code from your teacher.', alternates: await alt('/class'), robots: { index: false } };
}
export default function Page() { return <JoinClass />; }
