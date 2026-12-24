export const money = (minor: number, currency: string) => new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(minor / 100);
export interface Product { id: string; kind: 'game' | 'asset-pack'; title: string; description: string; pricing: 'fixed' | 'pwyw'; price_minor: number; suggested_minor: number | null; currency: string; licence: string; studio_slug: string; studio_name: string; store_theme: string; game_slug: string | null; thumbnail_path: string | null; asset_bytes: number | null }
export const priceText = (p: Pick<Product, 'pricing' | 'price_minor' | 'currency'>) => p.pricing === 'pwyw' ? (p.price_minor === 0 ? 'Pay what you want' : `Pay what you want, from ${money(p.price_minor, p.currency)}`) : money(p.price_minor, p.currency);
/** Creator storefront themes (MKT-002): fixed palettes, never custom code or CSS. */
export const THEMES: Record<string, { bg: string; accent: string; label: string }> = {
  classic: { bg: '#141a2e', accent: '#ffd166', label: 'Classic' },
  midnight: { bg: '#0a0c1a', accent: '#8ea8ff', label: 'Midnight' },
  meadow: { bg: '#10261a', accent: '#9be37c', label: 'Meadow' },
  sunrise: { bg: '#2a1420', accent: '#ff9a6b', label: 'Sunrise' },
  arcade: { bg: '#1c0f2e', accent: '#ff6bd6', label: 'Arcade' },
};
