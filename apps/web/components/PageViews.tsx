'use client';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { sectionFor, track } from '@/lib/analytics';

/** page_view events (ANA-001), only for visitors who opted in. */
export function PageViews() {
  const path = usePathname();
  useEffect(() => { track('page_view', { section: sectionFor(path) }); }, [path]);
  return null;
}
