export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
/** Server-side calls can use an internal address (e.g. inside Docker). */
export const API_INTERNAL_URL = process.env.API_INTERNAL_URL ?? API_URL;
export const GAMES_ORIGIN = process.env.NEXT_PUBLIC_GAMES_ORIGIN ?? 'http://localhost:4100';
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000';
/** Working brand name: pending trademark and domain checks (see docs/BRAND.md). */
export const BRAND = process.env.NEXT_PUBLIC_BRAND_NAME ?? 'Joyloop';
