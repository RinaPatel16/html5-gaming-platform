import type { Metadata } from 'next';
import { ConsentCentre } from '@/components/ConsentCentre';
import { alt } from '@/lib/locale-server';
export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Cookie and privacy choices', description: 'Choose which optional data we may use. Everything optional is off until you turn it on.', alternates: await alt('/privacy-choices') };
}
export default function Page() { return <ConsentCentre />; }
