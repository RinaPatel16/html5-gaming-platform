'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, getMe } from '@/lib/client-api';
import type { GameCard, HomeSection } from '@/lib/types';
import { Rail } from './GameCard';

export type Device = 'desktop' | 'mobile' | 'tablet';
/** Best-effort device class from the browser (Smart Compatibility, DIS-024). Never sent anywhere except as a filter. */
export function detectDevice(): Device {
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  if (!coarse) return 'desktop';
  return Math.min(window.screen.width, window.screen.height) >= 600 ? 'tablet' : 'mobile';
}
const LABEL: Record<Device, string> = { desktop: 'computer', mobile: 'phone', tablet: 'tablet' };

/** "Picked for you" (DIS-015) and "Great on this device" (DIS-024), fetched with the player's own session. */
export function PersonalRails() {
  const [forYou, setForYou] = useState<GameCard[] | null>(null);
  const [deviceRail, setDeviceRail] = useState<{ title: string; games: GameCard[] } | null>(null);
  useEffect(() => {
    const device = detectDevice();
    getMe().then((me) => {
      if (!me) return;
      api<{ personal: boolean; items: GameCard[] }>(`/recommendations?device=${device}`).then((r) => setForYou(r.personal ? r.items : null)).catch(() => undefined);
    });
    api<{ sections: HomeSection[] }>(`/home?device=${device}`).then((r) => {
      const s = r.sections.find((x) => x.kind === 'device');
      if (s?.games.length) setDeviceRail({ title: `${s.title} (${LABEL[device]})`, games: s.games });
    }).catch(() => undefined);
  }, []);
  return (
    <>
      {forYou && forYou.length > 0 && (
        <div data-testid="for-you">
          <Rail title="Picked for you" games={forYou} />
          <p className="small muted" style={{ marginTop: -8 }}>Based on games you played here. <Link href="/profile?tab=privacy">Change or turn off</Link></p>
        </div>
      )}
      {deviceRail && <div data-testid="device-rail"><Rail title={deviceRail.title} games={deviceRail.games} /></div>}
    </>
  );
}
