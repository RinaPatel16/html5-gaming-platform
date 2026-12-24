import { Router, type Request } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requireUser } from '../auth';
import { withTx } from '../db';
import { ApiError, badRequest, notFound, parse, rateLimit } from '../http';
import { issueIdentity, playerIdFor } from '../services/identity';

/** Same numbers as the SDK's DATA_LIMITS (packages/sdk/src/protocol.ts). */
export const DATA_LIMITS = { maxKeys: 50, maxValueBytes: 4096, maxTotalBytes: 65536 } as const;
const KEY = z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/);

/**
 * Platform services a game reaches through the host (Phase 6 C). The game never talks to the API itself:
 * the player's page forwards each request for the current session, so the game frame never holds a portal token.
 */
export function devServiceRoutes(db: pg.Pool) {
  const r = Router();

  /** The session proves which game is asking; sessions older than a day can't be used. */
  const sessionOf = async (req: Request) => {
    const u = requireUser(req);
    const s = (await db.query(`SELECT s.id, s.game_id, s.preview, g.slug FROM game_sessions s JOIN games g ON g.id=s.game_id
      WHERE s.id=$1 AND s.user_id=$2 AND s.started_at > now() - interval '24 hours'`, [parse(z.string().uuid(), req.params.id), u.id])).rows[0];
    if (!s) throw notFound('Session');
    return { u, s: s as { id: string; game_id: string; preview: boolean; slug: string } };
  };

  /** DEV-007: a signed, short-lived identity for this player in this game only. */
  r.post('/game-sessions/:id/identity', rateLimit('identity', 30, 60_000), async (req, res) => {
    const { u, s } = await sessionOf(req);
    // Names are shared only for full accounts that are not child profiles; everyone else is anonymous to the game.
    const name = u.kind === 'player' && !u.managedBy ? (u.displayName ?? u.username) : null;
    const { token, claims } = issueIdentity({ aud: s.slug, sub: playerIdFor(s.game_id, u.id), name, guest: u.kind === 'guest', preview: s.preview });
    res.json({ token, playerId: claims.sub, name, guest: claims.guest, expiresAt: new Date(claims.exp * 1000).toISOString() });
  });

  /* DEV-009: per-player values for this game, with quotas. */
  const scopeOf = (preview: boolean) => (preview ? 'preview' : 'live');
  r.get('/game-sessions/:id/data', async (req, res) => {
    const { u, s } = await sessionOf(req);
    const rows = (await db.query('SELECT key, bytes FROM game_data WHERE game_id=$1 AND user_id=$2 AND scope=$3 ORDER BY key', [s.game_id, u.id, scopeOf(s.preview)])).rows;
    res.json({ keys: rows.map((x) => x.key), usage: { keys: rows.length, bytes: rows.reduce((a, x) => a + x.bytes, 0) }, limits: DATA_LIMITS });
  });
  r.get('/game-sessions/:id/data/:key', async (req, res) => {
    const { u, s } = await sessionOf(req);
    const key = parse(KEY, req.params.key);
    const row = (await db.query('SELECT value FROM game_data WHERE game_id=$1 AND user_id=$2 AND scope=$3 AND key=$4', [s.game_id, u.id, scopeOf(s.preview), key])).rows[0];
    res.json({ value: row ? row.value : null });
  });
  r.put('/game-sessions/:id/data/:key', rateLimit('game-data', 120, 60_000), async (req, res) => {
    const { u, s } = await sessionOf(req);
    const key = parse(KEY, req.params.key);
    const body = parse(z.object({ value: z.unknown() }), req.body);
    if (body.value === undefined) throw badRequest('Send a value');
    const json = JSON.stringify(body.value);
    const bytes = Buffer.byteLength(json);
    if (bytes > DATA_LIMITS.maxValueBytes) throw new ApiError(413, 'too_large', `A value can be at most ${DATA_LIMITS.maxValueBytes} bytes`);
    await withTx(db, async (tx) => {
      // Lock this player's rows for the game so two writes can't both slip under the quota.
      const rows = (await tx.query('SELECT key, bytes FROM game_data WHERE game_id=$1 AND user_id=$2 AND scope=$3 FOR UPDATE', [s.game_id, u.id, scopeOf(s.preview)])).rows;
      const others = rows.filter((x) => x.key !== key);
      if (others.length >= DATA_LIMITS.maxKeys) throw new ApiError(409, 'quota', `A game can keep at most ${DATA_LIMITS.maxKeys} values per player`);
      if (others.reduce((a, x) => a + x.bytes, 0) + bytes > DATA_LIMITS.maxTotalBytes) throw new ApiError(409, 'quota', `A game can keep at most ${DATA_LIMITS.maxTotalBytes / 1024} KB per player`);
      await tx.query(`INSERT INTO game_data(game_id,user_id,scope,key,value,bytes) VALUES ($1,$2,$3,$4,$5::jsonb,$6)
        ON CONFLICT (game_id,user_id,scope,key) DO UPDATE SET value=EXCLUDED.value, bytes=EXCLUDED.bytes, updated_at=now()`, [s.game_id, u.id, scopeOf(s.preview), key, json, bytes]);
    });
    res.json({ ok: true, bytes });
  });
  r.delete('/game-sessions/:id/data/:key', async (req, res) => {
    const { u, s } = await sessionOf(req);
    await db.query('DELETE FROM game_data WHERE game_id=$1 AND user_id=$2 AND scope=$3 AND key=$4', [s.game_id, u.id, scopeOf(s.preview), parse(KEY, req.params.key)]);
    res.status(204).end();
  });

  return r;
}
