import type { Metadata } from 'next';
import { Inspector } from './Inspector';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'SDK inspector', description: 'Test your game with the platform SDK: see every message, simulate the host, ads, identity and data, and check scores before you upload.', alternates: await alt('/developers/inspector') };
}
export default function Page() { return <Inspector />; }
