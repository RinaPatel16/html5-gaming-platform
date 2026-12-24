import type { Metadata } from 'next';
import { Library } from './Library';

export const metadata: Metadata = { title: 'Your library', robots: { index: false } };
export default function Page() { return <Library />; }
