import type { Metadata } from 'next';
import { GroupsHome } from './GroupsHome';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Teams and clubs', description: 'Join a club for the games you love, or make a small team with friends and compete on team boards.', alternates: await alt('/groups') };
}
export default function Page() { return <GroupsHome />; }
