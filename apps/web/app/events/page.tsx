import type { Metadata } from 'next';
import { EventsCalendar } from './EventsCalendar';

export const metadata: Metadata = { title: 'Events calendar', description: 'Live and upcoming events, tournaments, seasons and challenges on Joyloop.', alternates: { canonical: '/events' } };
export default function Page() { return <EventsCalendar />; }
