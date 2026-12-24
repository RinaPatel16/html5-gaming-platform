'use client';
/**
 * First-party analytics client (ANA-001). Nothing is queued unless the visitor opted in to analytics,
 * and the server checks consent again before storing. Events carry a random id so retries are not double-counted.
 */
import { readConsent } from '@/components/ConsentCentre';
import { API_URL } from './config';
import { getMe } from './client-api';

type Props = Record<string, string | number | boolean>;
interface Queued { id: string; name: string; props: Props; at: string; path: string }
let queue: Queued[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

export function track(name: string, props: Props = {}) {
  if (typeof window === 'undefined' || !readConsent().analytics) return;
  queue.push({ id: crypto.randomUUID(), name, props, at: new Date().toISOString(), path: location.pathname.slice(0, 200) });
  if (queue.length >= 20) void flush();
  else if (!timer) timer = setTimeout(() => { void flush(); }, 4000);
}

export async function flush() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!queue.length) return;
  const batch = queue.splice(0, 50);
  if (!(await getMe())) return; // no session: nothing to attribute, drop quietly
  await fetch(`${API_URL}/api/v1/events`, {
    method: 'POST', credentials: 'include', keepalive: true,
    headers: { 'content-type': 'application/json', 'x-h5-client': 'web' },
    body: JSON.stringify({ events: batch }),
  }).catch(() => { queue.unshift(...batch.slice(0, 20)); });
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { void flush(); });
  // Withdrawing consent clears anything not yet sent.
  window.addEventListener('h5:consent', () => { if (!readConsent().analytics) queue = []; });
}

export function sectionFor(path: string): string {
  const first = path.split('/')[1] ?? '';
  const map: Record<string, string> = { '': 'home', games: 'games', game: 'game', category: 'category', categories: 'category', collections: 'collection', daily: 'daily', quests: 'quests', leaderboards: 'leaderboards', profile: 'profile', search: 'search' };
  return map[first] ?? 'other';
}

/** Anonymous game-load outcome; no identifiers, so it is sent regardless of analytics consent. */
export function reportLoad(game: string, ok: boolean, ms: number, build?: string | null) {
  void fetch(`${API_URL}/api/v1/telemetry/load`, { method: 'POST', credentials: 'omit', keepalive: true, headers: { 'content-type': 'application/json', 'x-h5-client': 'web' }, body: JSON.stringify({ game, ok, ms: Math.max(0, Math.round(ms)), ...(build ? { build } : {}) }) }).catch(() => undefined);
}
