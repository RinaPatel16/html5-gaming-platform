import { SITE_URL } from '@/lib/config';

/** RFC 9116 security.txt (SEC-014). Reports go through the on-site form; no personal email is published. */
export function GET() {
  const expires = new Date(Date.now() + 180 * 86400_000).toISOString();
  const body = [
    `Contact: ${SITE_URL}/security`,
    `Expires: ${expires}`,
    `Policy: ${SITE_URL}/security`,
    'Preferred-Languages: en',
    `Canonical: ${SITE_URL}/.well-known/security.txt`,
    '',
  ].join('\n');
  return new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=86400' } });
}
