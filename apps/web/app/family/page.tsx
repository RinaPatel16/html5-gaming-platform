import type { Metadata } from 'next';
import { FamilyHub } from './FamilyHub';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Family', description: 'Child profiles with time settings, family game picks, private family rooms and a shared family device.', alternates: await alt('/family') };
}
export default function Page() { return <FamilyHub />; }
