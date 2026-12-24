export type AiDisclosure = 'none' | 'assets' | 'code' | 'assets-and-code';
export interface GameCard {
  aiDisclosure?: AiDisclosure | null;
  thumbTest?: { id: string; urlB: string } | null;
  id: string; slug: string; title: string; shortDescription: string; developer: string; releaseDate: string; source: string;
  categories: string[]; tags: string[]; thumbnailUrl: string; orientation: 'portrait' | 'landscape' | 'any'; devices: string[]; inputs: string[];
  sessionMinutes: number; difficulty: string; ageRating: string; moods: string[]; accessibility: string[]; capabilities: string[]; languages?: string[];
  verification: 'replay' | 'plausibility' | 'none'; sizeKb: number; series: string | null; featured: boolean; plays7d: number; badges: string[];
  players?: string; exclusive?: boolean; previewUrl?: string | null; reason?: string; note?: string;
  rating?: { likes: number; dislikes: number; total: number; likedPercent: number | null };
}
export interface GameDetail extends GameCard {
  description: string; howToPlay: string; controls: Record<string, string>; entryUrl: string; gamesOrigin: string;
  build?: { buildId: string | null; rollout: { buildId: string; percent: number; entryUrl: string } | null } | null;
  developerInfo?: { studio: string; profileSlug: string | null; aiDisclosure: 'none' | 'assets' | 'code' | 'assets-and-code'; aiNotes: string } | null;
  achievements: { id: string; name: string; description: string; xp: number }[]; related: GameCard[];
  screenshots?: { url: string; alt: string }[]; trailer?: { url: string; alt: string } | null;
  updates?: { version: string; notes: string; publishedAt: string }[]; seriesInfo?: { slug: string; title: string } | null;
  variants?: string[]; defaultVariant?: string; hintPolicy?: { mode: 'unranked' | 'penalty'; penalty: number }; version?: string | null;
}
export interface Collection { slug: string; title: string; description: string; kind: string; games: GameCard[] }
export interface Category { slug: string; name: string; description: string; gameCount: number }
export interface HomeSection { key: string; title: string; kind: string; games: GameCard[]; why?: string; pinned?: boolean }
export interface User { id: string; kind: 'guest' | 'player'; role: string; username: string | null; displayName: string | null; managed?: boolean }
