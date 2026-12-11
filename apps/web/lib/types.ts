export interface GameCard {
  id: string; slug: string; title: string; shortDescription: string; developer: string; releaseDate: string; source: string;
  categories: string[]; tags: string[]; thumbnailUrl: string; orientation: 'portrait' | 'landscape' | 'any'; devices: string[]; inputs: string[];
  sessionMinutes: number; difficulty: string; ageRating: string; moods: string[]; accessibility: string[]; capabilities: string[];
  verification: 'replay' | 'plausibility' | 'none'; sizeKb: number; series: string | null; featured: boolean; plays7d: number; badges: string[];
}
export interface GameDetail extends GameCard {
  description: string; howToPlay: string; controls: Record<string, string>; entryUrl: string; gamesOrigin: string;
  achievements: { id: string; name: string; description: string; xp: number }[]; related: GameCard[];
}
export interface Category { slug: string; name: string; description: string; gameCount: number }
export interface HomeSection { key: string; title: string; kind: string; games: GameCard[] }
export interface User { id: string; kind: 'guest' | 'player'; role: string; username: string | null; displayName: string | null }
