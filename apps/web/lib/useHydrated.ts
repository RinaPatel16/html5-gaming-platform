'use client';
import { useSyncExternalStore } from 'react';

const subscribe = () => () => undefined;
/**
 * False in the server-rendered page and true once React runs in the browser. Forms whose values live in React state
 * stay disabled until then, so nothing typed before the page is ready is silently lost (seen on slower browsers).
 */
export function useHydrated() {
  return useSyncExternalStore(subscribe, () => true, () => false);
}
