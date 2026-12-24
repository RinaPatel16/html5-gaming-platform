import type { Metadata } from 'next';
import { EventsCalendar } from './EventsCalendar';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Events calendar', description: 'Live and upcoming events, tournaments, seasons and challenges on Joyloop.', alternates: await alt('/events') };
}
export default function Page() { return <EventsCalendar />; }
