import { NextResponse, type NextRequest } from 'next/server';
import { API_INTERNAL_URL as API_INTERNAL } from '@/lib/config';

/** QR instant launch (MKT-010): a partner's printed or on-screen QR opens the game straight away and is counted. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ publisher: string; slug: string }> }) {
  const { publisher, slug } = await params;
  const ok = /^[a-z0-9-]{3,40}$/.test(publisher) && /^[a-z0-9-]{2,60}$/.test(slug);
  if (ok) {
    await fetch(`${API_INTERNAL}/api/v1/embed/${publisher}/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-h5-client': 'web' }, body: JSON.stringify({ game: slug, kind: 'launch' }), cache: 'no-store' }).catch(() => undefined);
  }
  return NextResponse.redirect(new URL(ok ? `/game/${slug}?ref=${publisher}#play` : '/', req.url), 302);
}
