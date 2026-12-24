import { getJson, NotFoundError } from './server-api';

export interface EmbedGame { slug: string; title: string; shortDescription: string; thumbnailUrl: string; embedUrl: string; orientation: string; sessionMinutes: number; languages: string[] }
export interface EmbedConfig { publisher: { slug: string; name: string; sandbox: boolean }; allowedOrigins: string[]; games: EmbedGame[] }

/** A publisher's embed set-up (MKT-007), or null when there is none (unknown, suspended or portal closed). */
export async function embedConfig(publisher: string): Promise<EmbedConfig | null> {
  if (!/^[a-z0-9-]{3,40}$/.test(publisher)) return null;
  try { return await getJson<EmbedConfig>(`/embed/${publisher}`, 60); } catch (e) { if (e instanceof NotFoundError) return null; throw e; }
}
