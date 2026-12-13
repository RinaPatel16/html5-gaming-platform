const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const GAMES = process.env.NEXT_PUBLIC_GAMES_ORIGIN ?? 'http://localhost:4100';
const isDev = process.env.NODE_ENV !== 'production';

/** Portal security headers. Games run only inside frames from the isolated games origin. */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: ${GAMES}`,
  `media-src 'self' ${GAMES}`, // trailers are self-hosted on the games origin
  `connect-src 'self' ${API}${isDev ? ' ws:' : ''}`,
  `frame-src ${GAMES}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** @type {import('next').NextConfig} */
export default {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@h5/sdk'],
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'Content-Security-Policy', value: csp },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
      ],
    }];
  },
};
