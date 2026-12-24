import { randomBytes } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requireUser } from '../auth';
import { ApiError, notFound, parse, rateLimit } from '../http';
import { sharedBus } from '../services/redis';

/**
 * Phone as controller (SOC-010). A big screen (TV mode, a laptop) asks for a pad code and shows it as a QR code. A phone
 * opens /pad/<code>, pairs, and its button presses reach the screen's stream, which passes them to the game as key
 * presses. One phone per screen; codes last 2 hours; button events are not stored.
 */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE = z.string().regex(/^[A-Z2-9]{6}$/);
const BUTTON = z.enum(['up', 'down', 'left', 'right', 'a', 'b', 'start']);

export function padRoutes(db: pg.Pool) {
  const r = Router();
  const streams = new Map<string, Set<Response>>();
  const bus = sharedBus();
  bus.subscribe('pads', (raw) => {
    const m = JSON.parse(raw) as { code: string; event: string; data: unknown };
    for (const res of streams.get(m.code) ?? []) res.write(`event: ${m.event}\ndata: ${JSON.stringify(m.data)}\n\n`);
  });
  const send = (code: string, event: string, data: unknown) => bus.publish('pads', JSON.stringify({ code, event, data }));
  const load = async (code: string) => (await db.query('SELECT * FROM pads WHERE code=$1 AND expires_at > now()', [code])).rows[0];

  r.post('/pads', rateLimit('pad-create', 10, 60_000), async (req, res) => {
    const u = requireUser(req);
    await db.query('DELETE FROM pads WHERE expires_at < now() OR screen_user_id=$1', [u.id]);
    for (let i = 0; i < 6; i++) {
      const code = Array.from(randomBytes(6), (b) => ALPHABET[b % ALPHABET.length]).join('');
      const ins = await db.query('INSERT INTO pads(code, screen_user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING code, expires_at', [code, u.id]);
      if (ins.rowCount) { res.status(201).json({ code, path: `/pad/${code}`, expiresAt: ins.rows[0].expires_at }); return; }
    }
    throw new Error('could not pick a pad code');
  });
  r.get('/pads/:code/events', async (req: Request, res: Response) => {
    const u = requireUser(req);
    const code = parse(CODE, req.params.code);
    const pad = await load(code);
    if (!pad || pad.screen_user_id !== u.id) throw notFound('Pad');
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(`retry: 2000\n\nevent: state\ndata: ${JSON.stringify({ paired: !!pad.phone_user_id })}\n\n`);
    if (!streams.has(code)) streams.set(code, new Set());
    streams.get(code)!.add(res);
    const beat = setInterval(() => res.write(': keep-alive\n\n'), 15_000);
    req.on('close', () => { clearInterval(beat); streams.get(code)?.delete(res); if (!streams.get(code)?.size) streams.delete(code); });
  });
  r.post('/pads/:code/pair', rateLimit('pad-pair', 20, 60_000), async (req, res) => {
    const u = requireUser(req);
    const code = parse(CODE, String(req.params.code).toUpperCase());
    const up = await db.query('UPDATE pads SET phone_user_id=$2, paired_at=now() WHERE code=$1 AND expires_at > now() AND (phone_user_id IS NULL OR phone_user_id=$2) RETURNING code', [code, u.id]);
    if (!up.rowCount) {
      if (await load(code)) throw new ApiError(409, 'pad_taken', 'Another phone is already paired with this screen.');
      throw notFound('Pad');
    }
    await send(code, 'state', { paired: true });
    res.json({ code, paired: true });
  });
  r.post('/pads/:code/input', rateLimit('pad-input', 1200, 60_000), async (req, res) => {
    const u = requireUser(req);
    const code = parse(CODE, req.params.code);
    const b = parse(z.object({ button: BUTTON, pressed: z.boolean() }), req.body);
    const pad = await load(code);
    if (!pad || pad.phone_user_id !== u.id) throw notFound('Pad');
    await send(code, 'input', b);
    res.status(204).end();
  });
  r.delete('/pads/:code', async (req, res) => {
    const u = requireUser(req);
    const code = parse(CODE, req.params.code);
    const del = await db.query('DELETE FROM pads WHERE code=$1 AND (screen_user_id=$2 OR phone_user_id=$2) RETURNING code', [code, u.id]);
    if (del.rowCount) await send(code, 'state', { paired: false, ended: true });
    res.status(204).end();
  });
  return r;
}
