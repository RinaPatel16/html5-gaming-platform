import type { Metadata } from 'next';
import { Inbox } from './Inbox';

export const metadata: Metadata = { title: 'Notifications', robots: { index: false } };
export default function Page() { return <Inbox />; }
