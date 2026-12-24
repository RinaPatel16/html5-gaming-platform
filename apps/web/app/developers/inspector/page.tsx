import type { Metadata } from 'next';
import { Inspector } from './Inspector';

export const metadata: Metadata = { title: 'SDK inspector', description: 'Test your game with the platform SDK: see every message, simulate the host, ads, identity and data, and check scores before you upload.', alternates: { canonical: '/developers/inspector' } };
export default function Page() { return <Inspector />; }
