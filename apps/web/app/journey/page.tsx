import type { Metadata } from 'next';
import { Journey } from './Journey';

export const metadata: Metadata = { title: 'Skill journey', robots: { index: false } };
export default function Page() { return <Journey />; }
