'use client';
import type { ReactNode } from 'react';
import { useHydrated } from '@/lib/useHydrated';

/**
 * Page content is server-rendered, so its fields and buttons appear before React runs. Anything typed or pressed in that
 * moment would be lost (seen on slower browsers: a sign-in or a level name came through empty). Until the page is
 * ready, its form controls are disabled; links keep working. The fieldset takes no space (display: contents).
 */
export function HydrationGate({ children }: { children: ReactNode }) {
  const hydrated = useHydrated();
  return <fieldset className="hydration-gate" disabled={!hydrated} aria-busy={!hydrated || undefined}>{children}</fieldset>;
}
