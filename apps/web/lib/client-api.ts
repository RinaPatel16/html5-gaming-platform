'use client';
import { API_URL } from './config';
import type { User } from './types';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}

/** Client fetch with cookie credentials and the CSRF header required for writes. */
/** On a white-label site the API is reached through the site's own host (see next.config rewrites), else directly. */
export function apiBase() {
  return typeof document !== 'undefined' && document.documentElement.dataset.tenant ? '' : API_URL;
}

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${apiBase()}/api/v1${path}`, {
    method: init.method ?? 'GET',
    credentials: 'include',
    headers: { 'content-type': 'application/json', 'x-h5-client': 'web', ...(typeof document !== 'undefined' && document.documentElement.dataset.tenant ? { 'x-h5-tenant': document.documentElement.dataset.tenant } : {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data?.error?.code ?? 'error', data?.error?.message ?? `Request failed (${res.status})`, data?.error?.details);
  return data as T;
}

let mePromise: Promise<User | null> | null = null;
/** Current user (guest or player) or null. Cached per page load; call refreshMe() after auth changes. */
export function getMe(): Promise<User | null> {
  mePromise ??= api<{ user: User }>('/auth/me').then((r) => r.user).catch(() => null);
  return mePromise;
}
export function refreshMe() { mePromise = null; window.dispatchEvent(new Event('h5:auth')); }

/** Ensure there is at least a guest session so play and favourites work without registration. */
export async function ensureUser(): Promise<User> {
  const me = await getMe();
  if (me) return me;
  const r = await api<{ user: User }>('/auth/guest', { method: 'POST' });
  mePromise = Promise.resolve(r.user);
  window.dispatchEvent(new Event('h5:auth'));
  return r.user;
}
