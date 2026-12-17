import type { Metadata } from 'next';
import { Upcoming } from './Upcoming';

export const metadata: Metadata = { title: 'Coming soon', description: 'New Joyloop originals on the way. Add them to your wishlist and we will tell you on launch day.', alternates: { canonical: '/upcoming' } };
export default function Page() { return <Upcoming />; }
