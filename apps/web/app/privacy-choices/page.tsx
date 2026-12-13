import type { Metadata } from 'next';
import { ConsentCentre } from '@/components/ConsentCentre';
export const metadata: Metadata = { title: 'Cookie and privacy choices', description: 'Choose which optional data we may use. Everything optional is off until you turn it on.', alternates: { canonical: '/privacy-choices' } };
export default function Page() { return <ConsentCentre />; }
