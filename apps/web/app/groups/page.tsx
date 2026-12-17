import type { Metadata } from 'next';
import { GroupsHome } from './GroupsHome';

export const metadata: Metadata = { title: 'Teams and clubs', description: 'Join a club for the games you love, or make a small team with friends and compete on team boards.', alternates: { canonical: '/groups' } };
export default function Page() { return <GroupsHome />; }
