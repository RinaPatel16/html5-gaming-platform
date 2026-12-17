import type { Metadata } from 'next';
import { ForumsHome } from './ForumsHome';

export const metadata: Metadata = { title: 'Community forums', description: 'Talk games, share tips and give feedback. Moderated, with a code of conduct.', alternates: { canonical: '/forums' } };
export default function Page() { return <ForumsHome />; }
