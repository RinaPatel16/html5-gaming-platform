import type { Metadata } from 'next';
import { Profile } from './Profile';
export const metadata: Metadata = { title: 'My profile', robots: { index: false } };
export default function Page() { return <Profile />; }
