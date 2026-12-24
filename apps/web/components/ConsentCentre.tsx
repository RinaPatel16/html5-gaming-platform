'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, ensureUser } from '@/lib/client-api';

export interface Consent { analytics: boolean; marketing: boolean; ads: boolean }
const KEY = 'h5consent';
/** Read the visitor's current choice. Anything optional stays off until a choice exists (SEC-013). */
export function readConsent(): Consent {
  try { const c = JSON.parse(localStorage.getItem(KEY) ?? 'null'); if (c && typeof c.analytics === 'boolean') return { ads: false, ...c }; } catch { /* ignore */ }
  return { analytics: false, marketing: false, ads: false };
}

/** Consent centre (SEC-013): strictly necessary storage is always on; everything else is opt-in and can be changed any time. */
export function ConsentCentre() {
  const [c, setC] = useState<Consent>({ analytics: false, marketing: false, ads: false });
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => { setC(readConsent()); }, []);
  async function save(next: Consent) {
    setC(next);
    localStorage.setItem(KEY, JSON.stringify(next));
    window.dispatchEvent(new Event('h5:consent'));
    try { await ensureUser(); await api('/me/consent', { method: 'PUT', body: next }); } catch { /* the local choice still applies */ }
    setSaved('Your choices are saved.');
  }
  return (
    <div className="card" style={{ maxWidth: 680 }}>
      <h1>Cookie and privacy choices</h1>
      <p>We only use what is needed to run the site unless you say otherwise. You can change these choices at any time, and they are recorded with the date and policy version.</p>
      <section>
        <h2>Strictly necessary <span className="badge">Always on</span></h2>
        <p className="small">Your sign-in or guest session, security checks and the display settings you pick. Without these the site can&apos;t work.</p>
      </section>
      <section>
        <h2>Product analytics</h2>
        <label><input type="checkbox" checked={c.analytics} onChange={(e) => save({ ...c, analytics: e.target.checked })} /> Help us improve with first-party usage statistics (which games load, start and finish). No advertising networks, no selling data.</label>
      </section>
      <section>
        <h2>Marketing</h2>
        <label><input type="checkbox" checked={c.marketing} onChange={(e) => save({ ...c, marketing: e.target.checked })} /> Let us measure our own promotions (for example, which announcement brought you here). We do not run third-party ads.</label>
      </section>
      <section>
        <h2>Ads</h2>
        <label><input type="checkbox" checked={c.ads} onChange={(e) => save({ ...c, ads: e.target.checked })} /> Link the ads I see to my account so you can limit how often I see them and spot fake clicks. Without this, ads (when they are on) are still shown but not linked to you. We never show ads to under-16s or on child profiles, and we never sell this data.</label>
      </section>
      {saved && <p className="notice" role="status">{saved}</p>}
      <p className="small muted">Read the <Link href="/privacy">privacy notice</Link> and <Link href="/cookies">cookie notice</Link>.</p>
    </div>
  );
}
