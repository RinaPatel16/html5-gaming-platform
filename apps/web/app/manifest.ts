import type { MetadataRoute } from 'next';
import { BRAND } from '@/lib/config';
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: BRAND, short_name: BRAND, description: 'Original browser games, instantly.', start_url: '/', display: 'standalone',
    background_color: '#0e0b1a', theme_color: '#6c3cff', icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
    shortcuts: [{ name: 'Daily challenges', url: '/daily' }, { name: 'All games', url: '/games' }],
  };
}
