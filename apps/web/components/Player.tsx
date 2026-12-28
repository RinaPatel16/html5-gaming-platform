'use client';
/**
 * Universal game player (charter §10). The game runs in a sandboxed iframe on a separate origin.
 * All communication goes through the validated HostBridge; scores are sent to the API, which
 * verifies them before anything is ranked or rewarded.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { HostBridge, type InspectorEntry } from '@h5/sdk/host';
import type { GameMessage, HostPayloadMap, PayloadMap, PlayMode } from '@h5/sdk/protocol';
import { api, ensureUser, refreshMe } from '@/lib/client-api';
import { SITE_URL } from '@/lib/config';
import { readPrefs, readControls, ControlsPanel } from './PrefsMenu';
import { reportLoad, track } from '@/lib/analytics';

type Phase = 'idle' | 'starting' | 'loading' | 'ready' | 'playing' | 'submitting' | 'result' | 'error';
interface Verdict { status: 'finished' | 'rejected'; integrity: string; score?: number; assisted?: boolean; ranked?: boolean; personalBest?: number; xpAwarded: number; achievements: { id: string; name: string; xp: number }[]; message?: string; challenge?: { code: string; target: number; beaten: boolean }; featuredBonus?: number; variant?: string; hintPenalty?: number }
interface Session { sessionId: string; nonce: string; seed: number; mode: PlayMode; dailyDate: string | null; note?: string; reveal?: boolean; variant?: string; variants?: string[]; gameVersion?: string | null; ghost?: { name: string; replay: unknown }; creation?: { id: string; kind: 'level' | 'mini'; title: string; author: string; config: unknown } }

const LOAD_TIMEOUT_MS = 15_000;

/** A stable 0–99 number per browser, so a staged rollout (DEV-016) shows each player the same build every time. */
function rolloutBucket(): number {
  try {
    const k = 'h5-rollout-bucket';
    let v = Number(localStorage.getItem(k));
    if (!Number.isInteger(v) || v < 0 || v > 99 || localStorage.getItem(k) === null) { v = Math.floor(Math.random() * 100); localStorage.setItem(k, String(v)); }
    return v;
  } catch { return 99; }
}
export interface BuildChoice { buildId: string | null; rollout: { buildId: string; percent: number; entryUrl: string } | null }

/** A white-label site's game skin (CMP-004), set by the layout; the SDK checks it again. */
function readSkin(): { skin?: { primary: string; accent: string; label: string } } {
  try { const raw = document.documentElement.dataset.skin; return raw ? { skin: JSON.parse(raw) } : {}; } catch { return {}; }
}

export function Player({ slug, title, entryUrl: liveEntryUrl, gamesOrigin, orientation, capabilities, initialMode = 'ranked', challengeCode, startLevel, build, previewToken, creationId, onLoadResult }: {
  slug: string; title: string; entryUrl: string; gamesOrigin: string; orientation: string; capabilities: string[]; initialMode?: PlayMode; startLevel?: number;
  /** Developer games: the live build and any staged rollout. */
  build?: BuildChoice | null;
  /** Developer preview or playtest key: plays an unreleased build, practice only, no rewards. */
  previewToken?: string;
  /** A player-made level or mini game (STU-011, STU-013): practice only, no rewards. */
  creationId?: string;
  /** Play a friend's Challenge Link: same seed as their run, scored on the challenge board only. */
  challengeCode?: string;
  /** Called once when the game loads or fails to load (audience tests, DEV-018). */
  onLoadResult?: (ok: boolean) => void;
}) {
  const choiceRef = useRef<{ entryUrl: string; buildId: string | null } | null>(null);
  const chooseBuild = () => {
    if (!choiceRef.current) {
      const r = build?.rollout;
      choiceRef.current = r && rolloutBucket() < r.percent ? { entryUrl: r.entryUrl, buildId: r.buildId } : { entryUrl: liveEntryUrl, buildId: build?.buildId ?? null };
    }
    return choiceRef.current;
  };
  const frameRef = useRef<HTMLIFrameElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const bridgeRef = useRef<HostBridge | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const loadedRef = useRef(false);
  const initSentRef = useRef(false);
  // Cloud save (PLY-025): the latest server copy, the pending game data and the debounce timer.
  const saveRef = useRef<{ loaded: boolean; data: unknown; version: number }>({ loaded: false, data: null, version: 0 });
  const pendingSaveRef = useRef<{ data: unknown } | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'conflict' | 'error'>('idle');
  const [phase, setPhase] = useState<Phase>('idle');
  const [mode, setMode] = useState<PlayMode>(initialMode);
  const [session, setSession] = useState<Session | null>(null);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [liveScore, setLiveScore] = useState<number | null>(null);
  const [log, setLog] = useState<InspectorEntry[]>([]);
  const [inspector, setInspector] = useState(false);
  const [declared, setDeclared] = useState<string[] | null>(null);
  const declaredRef = useRef<string[]>([]);
  const loadStartRef = useRef(0);
  const [theatre, setTheatre] = useState(false);
  const [showControls, setShowControls] = useState(false);
  const [leaveAsk, setLeaveAsk] = useState(false);
  const [lowMemory, setLowMemory] = useState(false);

  // Low-memory devices (PLY-029): ask games for fewer effects and say why.
  useEffect(() => { setLowMemory(((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 2); }, []);

  // Theatre mode (PLY-013): hide the site around the player; Escape leaves it.
  useEffect(() => {
    document.body.classList.toggle('theatre', theatre);
    if (!theatre) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setTheatre(false); };
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('keydown', esc); document.body.classList.remove('theatre'); };
  }, [theatre]);

  useEffect(() => { setInspector(new URLSearchParams(location.search).has('inspector')); setMuted(readPrefs().muted); }, []);

  const usesSave = capabilities.includes('save');

  const loadSave = useCallback(async () => {
    if (!usesSave) return;
    try {
      const sv = await api<{ data: unknown; version: number }>(`/me/saves/${slug}`);
      saveRef.current = { loaded: true, data: sv.data, version: sv.version };
    } catch { saveRef.current = { loaded: true, data: null, version: saveRef.current.version }; }
  }, [slug, usesSave]);

  const flushSave = useCallback(async (overwrite = false) => {
    if (saveTimerRef.current) { clearTimeout(saveTimerRef.current); saveTimerRef.current = null; }
    const pending = pendingSaveRef.current;
    if (!pending) return;
    setSaveState('saving');
    try {
      if (overwrite) await loadSave().then(() => undefined); // take the server's version number, keep our data
      const r = await api<{ version: number }>(`/me/saves/${slug}`, { method: 'PUT', body: { data: pending.data, expectedVersion: saveRef.current.version } });
      saveRef.current = { loaded: true, data: pending.data, version: r.version };
      if (pendingSaveRef.current === pending) pendingSaveRef.current = null;
      setSaveState('saved');
    } catch (e) {
      setSaveState((e as { status?: number }).status === 409 ? 'conflict' : 'error');
    }
  }, [slug, loadSave]);

  const flushSaveRef = useRef(flushSave);
  flushSaveRef.current = flushSave;
  const saveStateRef = useRef(saveState);
  saveStateRef.current = saveState;

  // Save whatever is pending when the player leaves.
  useEffect(() => () => { void flushSave(); }, [flushSave]);

  const startSession = useCallback(async (m: PlayMode): Promise<Session> => {
    await ensureUser();
    if (usesSave && !saveRef.current.loaded) await loadSave();
    const buildId = chooseBuild().buildId;
    const body = creationId ? { gameSlug: slug, creationId } : previewToken ? { gameSlug: slug, previewToken } : challengeCode ? { gameSlug: slug, challengeCode } : { gameSlug: slug, mode: m, ...(buildId ? { buildId } : {}) };
    const s = await api<Session>('/game-sessions', { method: 'POST', body });
    sessionRef.current = s;
    setSession(s);
    return s;
  }, [slug, usesSave, loadSave, challengeCode, previewToken, creationId]); // eslint-disable-line react-hooks/exhaustive-deps

  const onEvent = useCallback(async (msg: GameMessage) => {
    switch (msg.type) {
      case 'GAME_READY':
        setDeclared((msg.payload as PayloadMap['GAME_READY']).capabilities); declaredRef.current = (msg.payload as PayloadMap['GAME_READY']).capabilities; setPhase('ready');
        if (loadStartRef.current) { reportLoad(slug, true, performance.now() - loadStartRef.current, chooseBuild().buildId); loadStartRef.current = 0; onLoadResult?.(true); }
        break;
      case 'GAME_START': setPhase('playing'); setLiveScore(0); track('game_start', { game: slug, mode: sessionRef.current?.mode ?? 'ranked' }); break;
      case 'GAME_REQUEST': {
        // Platform services (DEV-007 identity, DEV-009 data), answered for the current session only.
        const p = msg.payload as PayloadMap['GAME_REQUEST'];
        const reply = (ok: boolean, result?: unknown, error?: string) => bridgeRef.current?.send('HOST_RESPONSE', { requestId: p.requestId, ok, ...(result !== undefined ? { result } : {}), ...(error ? { error } : {}) });
        const sid = sessionRef.current?.sessionId;
        const need = p.op === 'identity' ? 'identity' : p.op.startsWith('data.') ? 'data' : null;
        if (!sid || !need) { reply(false, undefined, 'Not available here'); break; }
        if (!declaredRef.current.includes(need)) { reply(false, undefined, `Declare the '${need}' capability in ready() first`); break; }
        const base = `/game-sessions/${sid}`;
        const k = p.key ? `/data/${encodeURIComponent(p.key)}` : '/data';
        const call: Promise<unknown> =
          p.op === 'identity' ? api<{ token: string; playerId: string; name: string | null; guest: boolean }>(`${base}/identity`, { method: 'POST' }).then(({ token, playerId, name, guest }) => ({ token, playerId, name, guest }))
          : p.op === 'data.get' ? api<{ value: unknown }>(`${base}${k}`).then((x) => x.value)
          : p.op === 'data.set' ? api(`${base}${k}`, { method: 'PUT', body: { value: p.value } }).then(() => true)
          : p.op === 'data.delete' ? api(`${base}${k}`, { method: 'DELETE' }).then(() => true)
          : api<{ keys: string[] }>(`${base}/data`).then((x) => x.keys);
        call.then((v) => reply(true, v)).catch((e) => reply(false, undefined, (e as Error).message));
        break;
      }
      case 'GAME_SAVE': {
        if (!usesSave || saveStateRef.current === 'conflict') break;
        pendingSaveRef.current = { data: (msg.payload as PayloadMap['GAME_SAVE']).data };
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(() => { void flushSaveRef.current(); }, 800);
        break;
      }
      case 'GAME_REVEAL': {
        // Hidden-information games ask the server for each card face (SCR-013); the frame never sees the seed.
        const p = msg.payload as PayloadMap['GAME_REVEAL'];
        const s = sessionRef.current;
        if (!s?.reveal) break;
        try {
          const r = await api<{ faces: { index: number; face: number }[] }>(`/game-sessions/${s.sessionId}/reveal`, { method: 'POST', body: { variant: p.variant, action: p.action, index: p.index } });
          if (sessionRef.current === s) bridgeRef.current?.send('HOST_REVEAL', { requestId: p.requestId, ok: true, faces: r.faces });
        } catch (e) {
          if (sessionRef.current === s) bridgeRef.current?.send('HOST_REVEAL', { requestId: p.requestId, ok: false, faces: [], error: (e as Error).message.slice(0, 200) });
        }
        break;
      }
      case 'GAME_SCORE_UPDATE': setLiveScore((msg.payload as PayloadMap['GAME_SCORE_UPDATE']).score); break;
      case 'GAME_LEVEL_COMPLETE': {
        // PLY-028: keep the address pointing at the next level, so it can be bookmarked, shared or handed off.
        const next = (msg.payload as PayloadMap['GAME_LEVEL_COMPLETE']).level + 1;
        const u = new URL(window.location.href); u.searchParams.set('level', String(next)); window.history.replaceState(window.history.state, '', u);
        window.dispatchEvent(new CustomEvent('h5:level', { detail: { slug, level: next } }));
        break;
      }
      case 'GAME_SCREENSHOT': {
        // SOC-016: hand the picture to the share form on the page; nothing is uploaded until the player chooses to.
        const p = msg.payload as PayloadMap['GAME_SCREENSHOT'];
        window.dispatchEvent(new CustomEvent('h5:screenshot', { detail: { slug, dataUrl: p.dataUrl } }));
        break;
      }
      case 'GAME_ERROR': {
        const p = msg.payload as PayloadMap['GAME_ERROR'];
        if (p.fatal) { setError(`The game reported a problem (${p.code}).`); setPhase('error'); }
        break;
      }
      case 'GAME_OVER': {
        const p = msg.payload as PayloadMap['GAME_OVER'];
        const s = sessionRef.current;
        if (!s) return;
        setPhase('submitting');
        try {
          const v = await api<Verdict>(`/game-sessions/${s.sessionId}/finish`, { method: 'POST', body: { score: p.score, durationMs: p.durationMs, replay: p.replay, assisted: p.assisted } });
          setVerdict(v);
          track('game_finish', { game: slug, mode: s.mode, counted: v.status === 'finished' });
          refreshMe();
          window.dispatchEvent(new CustomEvent('h5:score', { detail: { slug } }));
        } catch (e) {
          setVerdict({ status: 'rejected', integrity: 'unverified', xpAwarded: 0, achievements: [], message: (e as Error).message });
        }
        setPhase('result');
        break;
      }
    }
  }, [slug]); // eslint-disable-line react-hooks/exhaustive-deps -- save handling goes through refs so the bridge is not rebuilt mid-game

  // INN-009 and PLY-031: after a practice run, a coach tip; with the player's consent, help after a rough patch.
  const [coach, setCoach] = useState<{ tip: string; note: string } | null>(null);
  const [adaptive, setAdaptive] = useState<{ reason: string; suggestVariant: string | null } | null>(null);
  useEffect(() => {
    setCoach(null); setAdaptive(null);
    const s = sessionRef.current;
    if (phase !== 'result' || !s || s.mode !== 'practice' || verdict?.status !== 'finished') return;
    api<{ tip: string; note: string }>(`/game-sessions/${s.sessionId}/coach`).then(setCoach).catch(() => undefined);
    api<{ enabled: boolean; struggling?: boolean; reason?: string; suggestVariant?: string | null }>(`/games/${slug}/adaptive`)
      .then((a) => { if (a.enabled && a.struggling) setAdaptive({ reason: a.reason ?? '', suggestVariant: a.suggestVariant ?? null }); }).catch(() => undefined);
  }, [phase, verdict, slug]);
  // SOC-010: buttons from a paired phone controller arrive as h5:pad events and go to the game as key presses.
  useEffect(() => {
    const onPad = (e: Event) => { const d = (e as CustomEvent<{ button: string; pressed: boolean }>).detail; bridgeRef.current?.send('HOST_INPUT', d as HostPayloadMap['HOST_INPUT']); };
    window.addEventListener('h5:pad', onPad);
    return () => window.removeEventListener('h5:pad', onPad);
  }, []);

  // Create the bridge once the iframe exists. A layout effect, so it is listening before the frame can load.
  useLayoutEffect(() => {
    if (phase === 'idle') return;
    if (bridgeRef.current) return;
    bridgeRef.current = new HostBridge({
      frame: () => frameRef.current?.contentWindow ?? null,
      gamesOrigin,
      onEvent: (m) => { void onEvent(m); },
      onInspect: (e) => setLog((l) => [...l.slice(-199), e]),
    });
    return () => { bridgeRef.current?.destroy(); bridgeRef.current = null; };
  }, [phase === 'idle', gamesOrigin, onEvent]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load timeout with retry (charter §10).
  useEffect(() => {
    if (phase !== 'loading') return;
    const t = setTimeout(() => {
      if (loadStartRef.current) { reportLoad(slug, false, performance.now() - loadStartRef.current, chooseBuild().buildId); loadStartRef.current = 0; onLoadResult?.(false); }
      setError('The game is taking too long to load.'); setPhase('error');
    }, LOAD_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [phase]);

  // Warn before leaving mid-run, including the browser Back button (PLY-029).
  useEffect(() => {
    if (phase !== 'playing') return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', h);
    // One guard entry on top of the page: Back pops it and we ask instead of leaving.
    const guard = () => { if (!(history.state as { h5Guard?: boolean } | null)?.h5Guard) history.pushState({ h5Guard: true }, ''); };
    guard();
    const back = () => { setLeaveAsk(true); guard(); };
    window.addEventListener('popstate', back);
    return () => { window.removeEventListener('beforeunload', h); window.removeEventListener('popstate', back); };
  }, [phase]);

  function sendInit(s: Session) {
    const prefs = readPrefs();
    const reducedMotion = prefs.reducedMotion || prefs.lite || lowMemory || matchMedia('(prefers-reduced-motion: reduce)').matches;
    initSentRef.current = true;
    bridgeRef.current?.send('HOST_INIT', { sessionNonce: s.nonce, mode: s.mode, seed: s.seed, muted, reducedMotion, locale: document.documentElement.lang || 'en', ...readSkin(), reveal: !!s.reveal, controls: readControls(), ...(s.variant ? { variant: s.variant } : {}), ...(s.ghost ? { ghost: s.ghost } : {}), ...(s.creation ? { creation: s.creation } : {}), ...(startLevel && s.mode === 'practice' && !s.creation ? { startLevel } : {}), ...(usesSave ? { save: saveRef.current.data } : {}) });
  }

  async function play(m: PlayMode = mode) {
    setError(null); setVerdict(null); setLiveScore(null);
    if (!loadedRef.current) { loadStartRef.current = performance.now(); track('game_open', { game: slug }); }
    setPhase(loadedRef.current ? 'starting' : 'loading');
    try {
      const s = await startSession(m);
      if (loadedRef.current && initSentRef.current) { bridgeRef.current?.send('HOST_RESTART', { sessionNonce: s.nonce, mode: s.mode, seed: s.seed, reveal: !!s.reveal, ...(s.variant ? { variant: s.variant } : {}), ...(s.ghost ? { ghost: s.ghost } : {}), ...(s.creation ? { creation: s.creation } : {}) }); setPhase('ready'); }
      else if (loadedRef.current) sendInit(s); // the frame finished loading before the session was ready
      // otherwise HOST_INIT is sent from the iframe onLoad handler
    } catch (e) {
      setError((e as { code?: string }).code === 'premium_required' ? 'premium' : (e as Error).message);
      setPhase('error');
    }
  }

  function onFrameLoad() {
    loadedRef.current = true;
    const s = sessionRef.current;
    if (s) sendInit(s);
  }

  function reloadFrame() {
    loadedRef.current = false;
    initSentRef.current = false;
    setDeclared(null);
    if (frameRef.current) frameRef.current.src = frameSrc();
    void play();
  }
  const retry = reloadFrame;

  /** Conflict: another device saved newer progress. The player chooses which copy wins. */
  async function chooseOtherDeviceSave() {
    pendingSaveRef.current = null;
    await loadSave();
    setSaveState('idle');
    reloadFrame();
  }
  async function chooseThisDeviceSave() {
    setSaveState('idle');
    await flushSave(true);
  }

  function toggleMute() {
    const m = !muted;
    setMuted(m);
    bridgeRef.current?.send('HOST_SETTINGS', { muted: m });
  }

  async function fullscreen() {
    const el = wrapRef.current;
    if (!el) return;
    if (document.fullscreenElement) await document.exitFullscreen();
    else await el.requestFullscreen?.().catch(() => undefined);
    // Some games lock orientation better in fullscreen on mobile.
    const o = (screen as unknown as { orientation?: { lock?: (o: string) => Promise<void> } }).orientation;
    if (document.fullscreenElement && orientation !== 'any') await o?.lock?.(orientation).catch(() => undefined);
    frameRef.current?.focus();
  }

  const frameSrc = () => `${chooseBuild().entryUrl}?host=${encodeURIComponent(location.origin)}`;
  const canDaily = capabilities.includes('daily');
  const canChallenge = verdict?.status === 'finished' && !verdict.assisted && (verdict.integrity === 'verified' || verdict.integrity === 'plausible');

  return (
    <div className={theatre ? 'theatre-wrap' : undefined} role={theatre ? 'region' : undefined} aria-label={theatre ? `${title} in theatre mode` : undefined}>
      <div ref={wrapRef} className={`player ${orientation === 'portrait' ? 'portrait' : ''}`}>
        {phase !== 'idle' && (
          <iframe
            ref={frameRef}
            title={`${title} game`}
            src={typeof window !== 'undefined' ? frameSrc() : undefined}
            onLoad={onFrameLoad}
            sandbox="allow-scripts allow-same-origin allow-pointer-lock"
            allow="fullscreen; autoplay; gamepad; picture-in-picture"
            referrerPolicy="no-referrer"
            loading="eager"
          />
        )}
        {phase === 'idle' && (
          <div className="player-overlay">
            <h2 style={{ margin: 0 }}>{title}</h2>
            {!challengeCode && !creationId && <div className="row" style={{ justifyContent: 'center' }} role="group" aria-label="Play mode">
              <button className={`chip ${mode === 'ranked' ? 'active' : ''}`} aria-pressed={mode === 'ranked'} onClick={() => setMode('ranked')}>Ranked</button>
              {canDaily && <button className={`chip ${mode === 'daily' ? 'active' : ''}`} aria-pressed={mode === 'daily'} onClick={() => setMode('daily')}>Daily challenge</button>}
              <button className={`chip ${mode === 'practice' ? 'active' : ''}`} aria-pressed={mode === 'practice'} onClick={() => setMode('practice')}>Practice</button>
              {(initialMode === 'weekly' || initialMode === 'monthly') && <button className={`chip ${mode === initialMode ? 'active' : ''}`} aria-pressed={mode === initialMode} onClick={() => setMode(initialMode)}>{initialMode === 'weekly' ? 'Weekly challenge' : 'Monthly challenge'}</button>}
            </div>}
            <button className="btn" style={{ background: 'var(--accent)', color: '#1a1330', fontSize: '1.2rem', padding: '14px 32px' }} onClick={() => play()}>▶ Play now</button>
            <p className="small" style={{ opacity: 0.8, margin: 0 }}>No sign-up needed. Your progress is saved as a guest on this device.</p>
          </div>
        )}
        {(phase === 'loading' || phase === 'starting') && (
          <div className="player-overlay" aria-live="polite">
            <p>Loading {title}…</p>
            <div className="progress" role="progressbar" aria-label="Loading"><i style={{ width: phase === 'starting' ? '70%' : '35%' }} /></div>
          </div>
        )}
        {phase === 'submitting' && <div className="player-overlay" aria-live="polite"><p>Checking your result…</p></div>}
        {phase === 'result' && verdict && (
          <div className="player-overlay" aria-live="polite">
            <div className="result">
              {verdict.status === 'finished' ? (
                <>
                  <span className={`badge ${verdict.integrity === 'verified' ? 'verified' : ''}`}>{verdict.integrity === 'verified' ? '✓ Verified score' : verdict.integrity === 'plausible' ? 'Checked score' : 'Personal score'}</span>
                  <div className="score">{verdict.score}</div>
                  <p style={{ margin: 0 }}>
                    {verdict.challenge ? (verdict.challenge.beaten ? `You beat the challenge score of ${verdict.challenge.target}!` : `Challenge score to beat: ${verdict.challenge.target}.`)
                      : session?.mode === 'practice' ? 'Practice run (not ranked).' : verdict.assisted ? 'Hint used: not ranked.'
                      : verdict.hintPenalty ? `Hint penalty: −${verdict.hintPenalty}. Counted for the leaderboard.` : session?.mode === 'weekly' || session?.mode === 'monthly' ? `Counted for the ${session.mode} challenge board.` : 'Counted for the leaderboard.'}
                    {verdict.personalBest !== undefined && <> Personal best: <b>{verdict.personalBest}</b>.</>}
                  </p>
                  {verdict.xpAwarded > 0 && <p style={{ margin: 0 }}>+{verdict.xpAwarded} XP</p>}
                  {verdict.achievements.map((a) => <p key={a.id} style={{ margin: 0 }}>🏅 Achievement unlocked: <b>{a.name}</b></p>)}
                  {!!verdict.featuredBonus && <p style={{ margin: 0 }}>🌟 Today&apos;s featured achievement: +{verdict.featuredBonus} bonus XP</p>}
                </>
              ) : (
                <>
                  <h2 style={{ margin: 0 }}>Result not counted</h2>
                  <p style={{ maxWidth: 360 }}>{verdict.message ?? 'This score could not be confirmed, so it was not added to leaderboards.'} If you think this is wrong, you can <a href="/profile#scores" style={{ color: '#fff' }}>ask for a review</a> from your profile.</p>
                </>
              )}
              {coach && <p className="small" data-testid="coach-tip" style={{ margin: 0, maxWidth: 380 }}>🧭 <b>Coach:</b> {coach.note} {coach.tip}</p>}
              {adaptive && <p className="small" data-testid="adaptive-help" style={{ margin: 0, maxWidth: 380 }}>🤝 {adaptive.reason} <a href="#how-to-play" style={{ color: '#fff' }}>How to play</a>{adaptive.suggestVariant && <> · Try the <b>{adaptive.suggestVariant}</b> board from the mode menu.</>}</p>}
              <div className="row" style={{ justifyContent: 'center' }}>
                <button className="btn" style={{ background: 'var(--accent)', color: '#1a1330' }} onClick={() => play(session?.mode === 'daily' ? 'practice' : mode)}>Play again</button>
                {canChallenge && session && <ChallengeButton sessionId={session.sessionId} text={`I scored ${verdict.score} in ${title}. Can you beat it?`} />}
              </div>
            </div>
          </div>
        )}
        {phase === 'error' && error === 'premium' && (
          <div className="player-overlay" role="alert">
            <h2 style={{ margin: 0 }}>A Premium game</h2>
            <p>{title} is included with Premium.</p>
            <div className="row" style={{ justifyContent: 'center' }}>
              <a className="btn" href="/premium">See Premium</a>
              <a className="btn secondary" href="/surprise">Play something else</a>
            </div>
          </div>
        )}
        {phase === 'error' && error !== 'premium' && (
          <div className="player-overlay" role="alert">
            <h2 style={{ margin: 0 }}>Something went wrong</h2>
            <p>{error}</p>
            <div className="row" style={{ justifyContent: 'center' }}>
              <button className="btn" onClick={retry}>Try again</button>
              <a className="btn secondary" href="/surprise">Play something else</a>
            </div>
          </div>
        )}
      </div>

      <div className="player-bar">
        <div className="row small">
          {session?.variant && <span className="chip">{session.variant[0]!.toUpperCase() + session.variant.slice(1)}</span>}
          {lowMemory && <span className="muted small">Low-memory device: effects reduced</span>}
          {session && <span className="chip">{session.mode === 'daily' ? `Daily · ${session.dailyDate}` : session.mode === 'ranked' ? 'Ranked' : session.mode === 'challenge' ? 'Friend challenge' : session.mode === 'weekly' ? 'Weekly challenge' : session.mode === 'monthly' ? 'Monthly challenge' : 'Practice'}</span>}
          {liveScore !== null && phase === 'playing' && <span className="chip" aria-live="off">Score {liveScore}</span>}
          {session?.note && <span className="muted">{session.note}</span>}
          {saveState === 'saved' && <span className="muted" data-testid="save-status">Progress saved</span>}
          {saveState === 'error' && <span className="error-text" data-testid="save-status">Progress not saved. We&apos;ll try again next time.</span>}
        </div>
        <div className="row">
          <button className="icon-btn" onClick={toggleMute} aria-label={muted ? 'Unmute game' : 'Mute game'} aria-pressed={muted} disabled={phase === 'idle'}>{muted ? '🔇' : '🔊'}</button>
          {phase !== 'idle' && declared?.includes('pause') && <button className="icon-btn" aria-label="Pause game" onClick={() => bridgeRef.current?.send('HOST_PAUSE', {})}>⏸</button>}
          {declared?.includes('keyboard') && <button className="icon-btn" aria-label="Controls" aria-expanded={showControls} onClick={() => setShowControls(!showControls)}>🎮</button>}
          {phase !== 'idle' && declared?.includes('screenshot') && <button className="icon-btn" aria-label="Take a screenshot to share" onClick={() => bridgeRef.current?.send('HOST_SCREENSHOT', { requestId: Date.now() % 1_000_000 })}>📷</button>}
          <button className="icon-btn" onClick={() => setTheatre(!theatre)} aria-label={theatre ? 'Leave theatre mode' : 'Theatre mode'} aria-pressed={theatre}>▭</button>
          <button className="icon-btn" onClick={fullscreen} aria-label="Fullscreen" disabled={phase === 'idle'}>⛶</button>
          {!challengeCode && !creationId && phase !== 'idle' && phase !== 'playing' && <button className="btn ghost small" onClick={() => { setMode(mode); setPhase('idle'); loadedRef.current = false; initSentRef.current = false; }}>Change mode</button>}
        </div>
      </div>

      {showControls && <ControlsPanel onChange={(c) => bridgeRef.current?.send('HOST_SETTINGS', { controls: c })} />}

      {leaveAsk && (
        <div className="notice row" role="alertdialog" aria-label="Leave the game?" style={{ justifyContent: 'space-between' }}>
          <span>Leave the game? This run has not been submitted and will be lost.</span>
          <span className="row">
            <button className="btn small" autoFocus onClick={() => { setLeaveAsk(false); frameRef.current?.focus(); }}>Keep playing</button>
            <button className="btn secondary small" onClick={() => { setLeaveAsk(false); setPhase('idle'); setTimeout(() => history.go(-2), 0); }}>Leave</button>
          </span>
        </div>
      )}

      {saveState === 'conflict' && (
        <div className="notice row" role="alert" style={{ justifyContent: 'space-between' }}>
          <span>This game has newer progress saved from another device.</span>
          <span className="row">
            <button className="btn small" onClick={() => void chooseOtherDeviceSave()}>Use the other device&apos;s progress</button>
            <button className="btn secondary small" onClick={() => void chooseThisDeviceSave()}>Keep this device&apos;s progress</button>
          </span>
        </div>
      )}

      {inspector && (
        <details open className="card" style={{ padding: 12 }}>
          <summary><b>SDK inspector</b> <span className="small muted">({log.length} events, {bridgeRef.current?.rejected.count ?? 0} rejected)</span></summary>
          <p className="small muted">Declared capabilities: {declared?.join(', ') ?? '–'}</p>
          <div className="inspector" role="log">
            {log.map((e, i) => (
              <div key={i} className={e.ok ? '' : 'bad'}>{new Date(e.at).toISOString().slice(11, 23)} {e.direction === 'in' ? '←' : '→'} {e.type} {e.error ? `✗ ${e.error}` : JSON.stringify(e.payload)?.slice(0, 140)}</div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

/** Creates a Challenge Link for this run (same seed for friends) and shares or copies it. */
function ChallengeButton({ sessionId, text }: { sessionId: string; text: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'copied' | 'error'>('idle');
  const [url, setUrl] = useState<string | null>(null);
  async function share() {
    setState('busy');
    try {
      const link = url ?? `${SITE_URL}${(await api<{ path: string }>('/challenges', { method: 'POST', body: { sessionId } })).path}`;
      setUrl(link);
      if (navigator.share) { await navigator.share({ title: text, text, url: link }).catch(() => undefined); setState('idle'); return; }
      await navigator.clipboard?.writeText(`${text} ${link}`).catch(() => undefined);
      setState('copied');
    } catch { setState('error'); }
  }
  return (
    <span className="stack" style={{ gap: 4, alignItems: 'center' }}>
      <button className="btn secondary" style={{ background: '#ffffff2a', color: '#fff' }} onClick={share} disabled={state === 'busy'}>
        {state === 'copied' ? 'Challenge link copied' : state === 'busy' ? 'Creating link…' : 'Challenge a friend'}
      </button>
      {url && <a className="small" style={{ color: '#fff' }} href={url} data-testid="challenge-link">{url.replace(/^https?:\/\//, '')}</a>}
      {url && <a className="small" style={{ color: '#fff' }} href={`${url.replace(SITE_URL, '')}#send`}>Send to friends on Joyloop</a>}
      {state === 'error' && <span className="small">Couldn&apos;t create a link. Try again.</span>}
    </span>
  );
}
