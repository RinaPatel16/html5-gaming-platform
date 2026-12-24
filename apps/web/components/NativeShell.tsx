'use client';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';

type RN = { postMessage(s: string): void };
/**
 * PRF-006: when the site runs inside the React Native app shell (react-native-webview), tell the app which page is open
 * and when a score is saved, so it can show its own back button and share sheet. Does nothing in a normal browser.
 */
export function NativeShell() {
  const path = usePathname();
  useEffect(() => {
    const rn = (window as Window & { ReactNativeWebView?: RN }).ReactNativeWebView;
    if (!rn) return;
    document.documentElement.dataset.native = 'react-native';
    rn.postMessage(JSON.stringify({ protocol: 'joyloop-app/1', type: 'route', path, title: document.title }));
  }, [path]);
  useEffect(() => {
    const rn = (window as Window & { ReactNativeWebView?: RN }).ReactNativeWebView;
    if (!rn) return;
    const onScore = (e: Event) => rn.postMessage(JSON.stringify({ protocol: 'joyloop-app/1', type: 'score', game: (e as CustomEvent<{ slug: string }>).detail.slug }));
    window.addEventListener('h5:score', onScore);
    return () => window.removeEventListener('h5:score', onScore);
  }, []);
  return null;
}
