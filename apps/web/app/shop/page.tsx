import type { Metadata } from 'next';
import { Shop } from './Shop';

export const metadata: Metadata = { title: 'Shop', description: 'Profile frames, titles and streak shields for coins you earn by playing. Nothing random, no cash value.', alternates: { canonical: '/shop' } };
export default function Page() { return <Shop />; }
