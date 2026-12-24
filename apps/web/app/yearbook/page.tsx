import type { Metadata } from 'next';
import { Yearbook } from './Yearbook';

export const metadata: Metadata = { title: 'Your gaming yearbook', robots: { index: false } };
export default function Page() { return <Yearbook />; }
