import 'server-only';
import { API_INTERNAL_URL } from './config';

export class NotFoundError extends Error {}

/** Server-side fetch of public data (SSR/SSG). Personal data is always fetched client-side with credentials. */
export async function getJson<T>(path: string, revalidate = 30): Promise<T> {
  const res = await fetch(`${API_INTERNAL_URL}/api/v1${path}`, { next: { revalidate } });
  if (res.status === 404) throw new NotFoundError(path);
  if (!res.ok) throw new Error(`API ${res.status} for ${path}`);
  return (await res.json()) as T;
}
