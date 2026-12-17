'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError, refreshMe } from '@/lib/client-api';

/** Redeem a QR handoff (PLY-028). */
export function Redeem({ code }: { code: string }) {
  const router = useRouter();
  const [state, setState] = useState<{ kind: 'working' } | { kind: 'sign-in'; target: string } | { kind: 'error'; text: string }>({ kind: 'working' });
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    api<{ target: string; signedIn: string }>(`/handoffs/${encodeURIComponent(code)}/redeem`, { method: 'POST' })
      .then((r) => {
        if (r.signedIn === 'guest') refreshMe();
        if (r.signedIn === 'sign-in-needed') setState({ kind: 'sign-in', target: r.target });
        else router.replace(r.target);
      })
      .catch((e) => setState({ kind: 'error', text: (e as ApiError).status === 404 ? 'This code has expired or was already used. Make a new one on your other device.' : (e as ApiError).message }));
  }, [code, router]);
  return (
    <>
      <h1>Continue playing</h1>
      {state.kind === 'working' && <p role="status">Opening your game…</p>}
      {state.kind === 'sign-in' && (
        <div className="card">
          <p>Sign in here to keep your saves and scores together, or play straight away as a guest.</p>
          <div className="row"><Link className="btn" href={`/login?next=${encodeURIComponent(state.target)}`}>Sign in</Link><Link className="btn ghost" href={state.target}>Play as a guest</Link></div>
        </div>
      )}
      {state.kind === 'error' && <p className="notice" role="status">{state.text} <Link href="/">Home</Link></p>}
    </>
  );
}
