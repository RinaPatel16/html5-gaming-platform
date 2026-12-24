import { z } from 'zod';

/**
 * Provider adapter contract (PRV-001). Each third-party catalogue (once a licence agreement exists and the
 * owner approves it) gets one adapter that maps the provider's feed to this normalised shape.
 * Adapters never write to the database themselves; `syncProvider` validates, de-duplicates and stores drafts.
 */
export const providerGameSchema = z.object({
  providerGameId: z.string().min(1).max(120),
  title: z.string().trim().min(1).max(120),
  shortDescription: z.string().trim().max(200).default(''),
  description: z.string().trim().max(4000).default(''),
  howToPlay: z.string().trim().max(2000).default(''),
  developer: z.string().trim().min(1).max(120),
  releaseDate: z.string().date().optional(),
  launchUrl: z.string().url().startsWith('https://'),
  thumbnailUrl: z.string().url().startsWith('https://'),
  categories: z.array(z.string()).max(10).default([]),
  tags: z.array(z.string().max(40)).max(30).default([]),
  orientation: z.enum(['portrait', 'landscape', 'any']).default('any'),
  devices: z.array(z.enum(['desktop', 'mobile', 'tablet'])).min(1).default(['desktop']),
  inputs: z.array(z.enum(['keyboard', 'touch', 'mouse', 'gamepad'])).min(1).default(['mouse']),
  ageRating: z.string().max(20).default('all'),
  sizeKb: z.number().int().min(0).optional(),
  /** The provider's embed shows its own ads (PRV-007). We label these and never add our own ads on top. */
  providerAds: z.boolean().default(false),
});
export type ProviderGame = z.infer<typeof providerGameSchema>;

export interface ProviderPage { games: unknown[]; nextCursor?: string }

export interface ProviderAdapter {
  /** Stable id, e.g. "dev-fixture". Stored on imported games. */
  readonly id: string;
  readonly name: string;
  /** True for adapters that serve test data. Their games are labelled and can never be published. */
  readonly isFixture: boolean;
  listCatalogue(cursor?: string): Promise<ProviderPage>;
  /** Cheap reachability check used by health monitoring (PRV-004). */
  healthCheck(): Promise<{ ok: boolean; detail?: string }>;
}

/** Title fingerprint for duplicate detection across providers (PRV-003). */
export function fingerprint(title: string): string {
  return title.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\b(the|a|an|online|html5|game|free)\b/g, '').replace(/[^a-z0-9]+/g, '');
}
