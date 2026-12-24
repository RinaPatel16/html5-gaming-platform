/**
 * Shared shell for studio originals: SDK wiring, responsive canvas, HUD, overlays,
 * synthesized sound (no audio files), pause on tab switch, and accessibility helpers.
 */
import { H5Game } from '@h5/sdk/client';
import type { Capability, PlayMode } from '@h5/sdk/protocol';

// Left-handed mode (PLY-011): on-screen controls move to the left-hand side.
if (typeof document !== 'undefined') {
  const st = document.createElement('style');
  st.textContent = 'html[data-hand=left] .hud{flex-direction:row-reverse}html[data-hand=left] .hud>div{flex-direction:row-reverse}html[data-hand=left] .pad{direction:rtl}';
  document.head.appendChild(st);
}

export interface ShellOptions {
  title: string;
  width: number;
  height: number;
  capabilities: Capability[];
  howTo: string;
}

export interface Shell {
  sdk: H5Game;
  app: HTMLElement;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  hudLeft: HTMLElement;
  hudRight: HTMLElement;
  live: HTMLElement;
  sound: Sound;
  overlay: Overlay;
  fit(): void;
  announce(msg: string): void;
}

export class Sound {
  private ctx: AudioContext | null = null;
  muted = false;
  beep(freq: number, ms = 80, type: OscillatorType = 'sine', gain = 0.06) {
    if (this.muted) return;
    try {
      this.ctx ??= new AudioContext();
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = type;
      o.frequency.value = freq;
      g.gain.value = gain;
      g.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + ms / 1000);
      o.connect(g).connect(this.ctx.destination);
      o.start();
      o.stop(this.ctx.currentTime + ms / 1000);
    } catch { /* audio unavailable: silently continue */ }
  }
}

export class Overlay {
  readonly el: HTMLElement;
  constructor(parent: HTMLElement) {
    this.el = document.createElement('section');
    this.el.className = 'overlay';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-modal', 'false');
    parent.appendChild(this.el);
  }
  show(html: string, buttons: { label: string; onClick: () => void; secondary?: boolean; key?: string }[] = []) {
    this.el.innerHTML = html;
    const row = document.createElement('div');
    row.className = 'row';
    for (const b of buttons) {
      const btn = document.createElement('button');
      btn.className = 'btn' + (b.secondary ? ' secondary' : '');
      btn.textContent = b.label;
      btn.addEventListener('click', (e) => { e.stopPropagation(); b.onClick(); });
      row.appendChild(btn);
    }
    if (buttons.length) this.el.appendChild(row);
    this.el.hidden = false;
    (row.querySelector('button') as HTMLButtonElement | null)?.focus();
  }
  hide() { this.el.hidden = true; }
  get visible() { return !this.el.hidden; }
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function modeTag(mode: PlayMode): string {
  return `<span class="tag">${mode === 'daily' ? 'Daily challenge' : mode === 'ranked' ? 'Ranked' : mode === 'challenge' ? 'Friend challenge' : mode === 'weekly' ? 'Weekly challenge' : mode === 'monthly' ? 'Monthly challenge' : 'Practice'}</span>`;
}

export function createShell(opts: ShellOptions): Shell {
  const app = document.getElementById('app')!;
  const canvas = document.createElement('canvas');
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `${opts.title} play area`);
  app.appendChild(canvas);
  const ctx = canvas.getContext('2d')!;
  const hud = document.createElement('div');
  hud.className = 'hud';
  const hudLeft = document.createElement('div');
  const hudRight = document.createElement('div');
  hudRight.style.display = 'flex';
  hudRight.style.gap = '6px';
  hud.append(hudLeft, hudRight);
  app.appendChild(hud);
  const live = document.createElement('div');
  live.className = 'sr-only';
  live.setAttribute('aria-live', 'polite');
  app.appendChild(live);
  const sound = new Sound();
  const overlay = new Overlay(app);
  const sdk = new H5Game();

  const fit = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const scale = Math.min(app.clientWidth / opts.width, app.clientHeight / opts.height);
    canvas.style.width = `${Math.floor(opts.width * scale)}px`;
    canvas.style.height = `${Math.floor(opts.height * scale)}px`;
    canvas.width = Math.floor(opts.width * scale * dpr);
    canvas.height = Math.floor(opts.height * scale * dpr);
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
  };
  window.addEventListener('resize', fit);
  fit();
  // SOC-016: canvas games can hand the player a picture of the play area. Only games that declare 'screenshot' are asked.
  sdk.on('screenshot', () => { try { return canvas.toDataURL('image/jpeg', 0.85); } catch { return null; } });

  const announce = (m: string) => { live.textContent = m; };
  addPictureInPicture(canvas, hudRight, announce);
  return { sdk, app, canvas, ctx, hudLeft, hudRight, live, sound, overlay, fit, announce };
}

/**
 * Picture-in-picture (PLY-032): where the browser supports it, a HUD button shows the play area in a floating window.
 * The game keeps running in its frame, so the run is never restarted; keys still go to the game while it has focus.
 * Tab-switch auto-pause is skipped while the floating window is open.
 */
export function addPictureInPicture(canvas: HTMLCanvasElement, hud: HTMLElement, announce: (m: string) => void) {
  if (typeof document === 'undefined' || !document.pictureInPictureEnabled || typeof canvas.captureStream !== 'function') return null;
  let video: HTMLVideoElement | null = null;
  const btn = iconButton('Pop out into a floating window', '⧉', async () => {
    try {
      if (document.pictureInPictureElement) { await document.exitPictureInPicture(); return; }
      if (!video) {
        video = document.createElement('video');
        video.muted = true; video.playsInline = true;
        video.setAttribute('aria-hidden', 'true');
        video.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none';
        video.srcObject = canvas.captureStream(30);
        document.body.appendChild(video);
        video.addEventListener('enterpictureinpicture', () => { btn.setAttribute('aria-pressed', 'true'); announce('Playing in a floating window'); });
        video.addEventListener('leavepictureinpicture', () => { btn.setAttribute('aria-pressed', 'false'); announce('Back in the page'); canvas.focus(); });
      }
      await video.play();
      await video.requestPictureInPicture();
    } catch { announce('This browser could not open a floating window'); }
  });
  btn.dataset.pip = '';
  btn.setAttribute('aria-pressed', 'false');
  hud.appendChild(btn);
  return btn;
}

export function iconButton(label: string, text: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'btn icon';
  b.setAttribute('aria-label', label);
  b.textContent = text;
  b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
  return b;
}

/** Pause automatically when the tab/page is hidden (charter §10 tab-switch auto-pause). */
export function onHidden(fn: () => void) {
  document.addEventListener('visibilitychange', () => { if (document.hidden && !document.pictureInPictureElement) fn(); });
}

/** Swipe detection for touch steering. */
export function onSwipe(el: HTMLElement, fn: (dir: 'U' | 'D' | 'L' | 'R') => void) {
  let sx = 0, sy = 0, active = false;
  el.addEventListener('pointerdown', (e) => { sx = e.clientX; sy = e.clientY; active = true; });
  el.addEventListener('pointermove', (e) => {
    if (!active) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
    fn(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'R' : 'L') : (dy > 0 ? 'D' : 'U'));
    sx = e.clientX; sy = e.clientY;
  });
  const end = () => { active = false; };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

/** Saved progress shared by the originals: play count, best score and small preferences. */
export interface SaveData { v: 1; plays: number; best: number; lastPlayedAt: string | null; prefs: Record<string, string> }

/**
 * Progress that follows the player. Embedded: the portal passes the cloud save in HOST_INIT and the
 * game reports changes with GAME_SAVE (the portal stores them in the player's account).
 * Standalone: kept in localStorage. Incoming data is untrusted, so it is sanitised.
 */
export class Progress {
  data: SaveData = { v: 1, plays: 0, best: 0, lastPlayedAt: null, prefs: {} };
  constructor(private readonly sdk: H5Game, private readonly key: string) {}

  load(raw?: unknown) {
    let src = raw;
    if (!this.sdk.embedded) { try { src = JSON.parse(localStorage.getItem(`h5save:${this.key}`) ?? 'null'); } catch { src = null; } }
    this.data = Progress.sanitise(src);
  }

  static sanitise(raw: unknown): SaveData {
    const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(Math.min(v, 1e9)) : 0);
    const prefs: Record<string, string> = {};
    if (o.prefs && typeof o.prefs === 'object') {
      for (const [k, v] of Object.entries(o.prefs as Record<string, unknown>).slice(0, 10)) if (typeof v === 'string' && k.length <= 20 && v.length <= 40) prefs[k] = v;
    }
    return { v: 1, plays: num(o.plays), best: num(o.best), lastPlayedAt: typeof o.lastPlayedAt === 'string' && o.lastPlayedAt.length <= 40 ? o.lastPlayedAt : null, prefs };
  }

  /** Records a finished run. Returns true when it is a new personal best. */
  record(score: number): boolean {
    const isBest = score > this.data.best;
    this.data = { ...this.data, plays: this.data.plays + 1, best: Math.max(this.data.best, Math.floor(score)), lastPlayedAt: new Date().toISOString() };
    this.persist();
    return isBest && this.data.plays > 1;
  }

  setPref(k: string, v: string) { this.data = { ...this.data, prefs: { ...this.data.prefs, [k]: v } }; this.persist(); }

  summaryHtml(): string {
    return this.data.plays ? `<p class="progress"><small>Your best: <b>${this.data.best}</b> · Played ${this.data.plays} time${this.data.plays === 1 ? '' : 's'}</small></p>` : '';
  }

  private persist() {
    if (this.sdk.embedded) this.sdk.save(this.data);
    else { try { localStorage.setItem(`h5save:${this.key}`, JSON.stringify(this.data)); } catch { /* storage unavailable */ } }
  }
}
