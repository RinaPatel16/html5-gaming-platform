import type { Metadata } from 'next';
import { FamilyHub } from './FamilyHub';

export const metadata: Metadata = { title: 'Family', description: 'Child profiles with time settings, family game picks, private family rooms and a shared family device.', alternates: { canonical: '/family' } };
export default function Page() { return <FamilyHub />; }
