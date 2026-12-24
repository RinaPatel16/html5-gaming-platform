import { sharedBus } from '../services/redis';
import { assertFamilyGate, familyGate } from './family';
import { Router, type Request, type Response } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import { requireUser, type AuthUser } from '../auth';
import { withTx } from '../db';
import { ApiError, badRequest, forbidden, notFound, parse, rateLimit } from '../http';
import { engineFor, ROOM_ENGINES } from '../services/rooms';
import { isBlockedEitherWay } from './social';

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const code = z.string().trim().toUpperCase().regex(/^[A-Z2-9]{6}$/);
const forfeitMs = () => Number(process.env.ROOM_FORFEIT_MS ?? 60_000);

interface Room { code: string; game_id: string; slug: string; kind: string; pool: string; status: 'waiting' | 'playing' | 'over'; players: string[]; moves: number[]; first_seat: number; winner: number | null; end_reason: string | null; rematch: number[]; games_played: number; family_id: string | null; reports?: (number | null)[] }
interface Sub { res: Response; userId: string }

/**
 * Live two-player rooms (SOC-002 rooms with codes, SOC-003 quick match, SOC-008 spectators, SOC-009 reconnect and
 * latency). State lives in Postgres and the server replays every move, so a refresh or a dropped connection loses
 * nothing. Updates are pushed with Server-Sent Events. There is no chat: players only send moves.
 * Note: the live-update hub is per API process; running several instances needs a shared pub/sub (KNOWN_ISSUES).
 */
export function roomRoutes(db: pg.Pool) {
  const r = Router();
  const subs = new Map<string, Set<Sub>>();
  const lastSeen = new Map<string, number>(); // `${code}:${userId}` -> when their last stream closed
  const noRoom = () => new ApiError(404, 'not_found', 'No room with that code');

  const load = async (db2: pg.Pool | pg.PoolClient, c: string, lock = false): Promise<Room | null> =>
    (await db2.query<Room>(`SELECT r.*, g.slug FROM rooms r JOIN games g ON g.id=r.game_id WHERE r.code=$1 ${lock ? 'FOR UPDATE OF r' : ''}`, [c])).rows[0] ?? null;
  /** Family rooms (UX-008) are for one family only; child profiles see no other rooms. */
  const familyOk = (room: Room, u: AuthUser) => (room.family_id ? u.id === room.family_id || u.managedBy === room.family_id : !u.managedBy);
  const connected = (room: Room, seat: number) => [...(subs.get(room.code) ?? [])].some((s) => s.userId === room.players[seat]);
  const names = async (room: Room) => {
    const rows = (await db.query('SELECT id, display_name, username FROM users WHERE id = ANY($1)', [room.players])).rows;
    return room.players.map((id) => { const u = rows.find((x) => x.id === id); return u?.display_name ?? u?.username ?? 'Guest'; });
  };
  async function view(room: Room, userId: string) {
    const seat = room.players.indexOf(userId);
    const st = engineFor(room.slug).replay(room.moves, room.first_seat)!;
    const watchers = [...(subs.get(room.code) ?? [])].filter((s) => !room.players.includes(s.userId));
    return {
      code: room.code, game: room.slug, kind: room.kind, seat, names: await names(room), connected: room.players.map((_, i) => connected(room, i)),
      moves: room.moves, turn: st.turn, status: room.status, winner: room.winner, reason: room.end_reason ?? undefined,
      spectators: new Set(watchers.map((w) => w.userId)).size, rematch: room.rematch, gamesPlayed: room.games_played,
    };
  }
  /** Tells every API instance that a room changed; each sends the new view to its own streams (FND-015). */
  const bus = sharedBus();
  bus.subscribe('rooms', (c) => { void localBroadcast(c).catch(() => undefined); });
  async function broadcast(c: string) { await bus.publish('rooms', c); }
  async function localBroadcast(c: string) {
    const set = subs.get(c);
    if (!set?.size) return;
    const room = await load(db, c);
    if (!room) return;
    for (const s of set) s.res.write(`event: room\ndata: ${JSON.stringify(await view(room, s.userId))}\n\n`);
  }
  async function newCode(tx: pg.PoolClient) {
    for (let i = 0; i < 10; i++) {
      const c = Array.from(randomBytes(6), (b) => ALPHABET[b % ALPHABET.length]).join('');
      if (!(await tx.query('SELECT 1 FROM rooms WHERE code=$1', [c])).rowCount) return c;
    }
    throw new Error('Could not allocate a room code');
  }
  async function gameFor(tx: pg.PoolClient, slug: string) {
    const g = (await tx.query("SELECT id, source, capabilities FROM games WHERE slug=$1 AND status='published'", [slug])).rows[0];
    // Our own games have a referee; developer games that declare 'multiplayer' get relay rooms (DEV-010).
    const relay = g?.source === 'developer' && (g.capabilities as string[]).includes('multiplayer');
    if (!g || (!ROOM_ENGINES[slug] && !relay)) throw badRequest('This game has no two-player rooms');
    return g.id as string;
  }
  // Quick match keeps under-16s, adults and guests in separate pools (SOC-021).
  async function poolOf(u: AuthUser) {
    if (u.managedBy) return 'family';
    if (u.kind === 'guest') return 'guest';
    return (await db.query('SELECT age_band FROM users WHERE id=$1', [u.id])).rows[0]?.age_band === '13-15' ? 'u16' : 'adult';
  }
  async function finish(tx: pg.PoolClient, room: Room, winner: number, reason: string) {
    await tx.query("UPDATE rooms SET status='over', winner=$2, end_reason=$3, rematch='{}', reports='{null,null}', updated_at=now() WHERE code=$1", [room.code, winner, reason]);
    await tx.query('INSERT INTO room_results(code,game_id,players,winner,reason,moves) VALUES ($1,$2,$3,$4,$5,$6)', [room.code, room.game_id, room.players, winner, reason, room.moves]);
  }

  r.post('/rooms', rateLimit('room-create', 20, 60 * 60_000), async (req, res) => {
    const u = requireUser(req);
    const body = parse(z.object({ game: z.string().regex(/^[a-z0-9-]{2,60}$/), family: z.boolean().default(false) }), req.body);
    const pool = await poolOf(u);
    // Private family rooms (UX-008): a child's room is always family-only; a parent can choose one.
    const familyId = u.managedBy ?? (body.family && u.kind === 'player' ? u.id : null);
    const c = await withTx(db, async (tx) => {
      const gid = await gameFor(tx, body.game);
      assertFamilyGate(await familyGate(tx, u, gid));
      const c = await newCode(tx);
      await tx.query("INSERT INTO rooms(code,game_id,kind,pool,players,family_id) VALUES ($1,$2,'private',$3,$4,$5)", [c, gid, familyId ? 'family' : pool, [u.id], familyId]);
      return c;
    });
    res.status(201).json({ code: c });
  });

  r.post('/rooms/quick', rateLimit('room-quick', 30, 60 * 60_000), async (req, res) => {
    const u = requireUser(req);
    const body = parse(z.object({ game: z.string().regex(/^[a-z0-9-]{2,60}$/) }), req.body);
    if (u.managedBy) throw forbidden('Child profiles play with their family. Make a family room instead.');
    const pool = await poolOf(u);
    const out = await withTx(db, async (tx) => {
      const gid = await gameFor(tx, body.game);
      const open = await tx.query<{ code: string; players: string[] }>(`SELECT code, players FROM rooms WHERE kind='quick' AND status='waiting' AND game_id=$1 AND pool=$2
          AND created_at > now() - interval '30 minutes' AND NOT ($3 = ANY(players))
          AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id=$3 AND b.blocked_id=players[1]) OR (b.blocked_id=$3 AND b.blocker_id=players[1]))
        ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED`, [gid, pool, u.id]);
      const hit = open.rows[0];
      if (hit) {
        await tx.query("UPDATE rooms SET players=$2, status='playing', turn_started_at=now(), updated_at=now() WHERE code=$1", [hit.code, [...hit.players, u.id]]);
        return { code: hit.code, matched: true };
      }
      // Already waiting in a quick room for this game? Reuse it.
      const mine = (await tx.query("SELECT code FROM rooms WHERE kind='quick' AND status='waiting' AND game_id=$1 AND players[1]=$2 AND created_at > now() - interval '30 minutes'", [gid, u.id])).rows[0];
      if (mine) return { code: mine.code as string, matched: false };
      const c = await newCode(tx);
      await tx.query("INSERT INTO rooms(code,game_id,kind,pool,players) VALUES ($1,$2,'quick',$3,$4)", [c, gid, pool, [u.id]]);
      return { code: c, matched: false };
    });
    await broadcast(out.code);
    res.status(out.matched ? 200 : 201).json(out);
  });

  r.get('/rooms/:code', rateLimit('room-view', 240, 60_000), async (req, res) => {
    const u = requireUser(req);
    const room = await load(db, parse(code, req.params.code));
    if (!room || !familyOk(room, u)) throw noRoom();
    res.json(await view(room, u.id));
  });

  r.post('/rooms/:code/join', rateLimit('room-join', 60, 60_000), async (req, res) => {
    const u = requireUser(req);
    const c = parse(code, req.params.code);
    const seat = await withTx(db, async (tx) => {
      const room = await load(tx, c, true);
      if (!room) throw noRoom();
      if (await isBlockedEitherWay(tx, u.id, room.players[0]!)) throw noRoom();
      const s = room.players.indexOf(u.id);
      if (s >= 0) return s;
      if (!familyOk(room, u)) throw noRoom();
      if (room.status === 'waiting' && room.players.length === 1 && room.kind === 'private') {
        await tx.query("UPDATE rooms SET players=$2, status='playing', turn_started_at=now(), updated_at=now() WHERE code=$1", [c, [...room.players, u.id]]);
        return 1;
      }
      return -1; // room is full: watch as a spectator (SOC-008)
    });
    await broadcast(c);
    res.json({ seat });
  });

  r.post('/rooms/:code/move', rateLimit('room-move', 240, 60_000), async (req, res) => {
    const u = requireUser(req);
    const c = parse(code, req.params.code);
    const body = parse(z.object({ move: z.number().int().min(0).max(1000), n: z.number().int().min(0).max(1000) }), req.body);
    await withTx(db, async (tx) => {
      const room = await load(tx, c, true);
      if (!room) throw noRoom();
      const seat = room.players.indexOf(u.id);
      if (seat < 0) throw new ApiError(403, 'forbidden', 'Spectators cannot move');
      if (room.status !== 'playing') throw new ApiError(409, 'not_playing', 'The game is not in progress');
      // n is the number of moves the sender has seen; a stale or duplicate send is refused, never applied twice.
      if (body.n !== room.moves.length) throw new ApiError(409, 'stale', 'The board changed. Try again.');
      const engine = engineFor(room.slug);
      if (engine.replay(room.moves, room.first_seat)!.turn !== seat) throw new ApiError(409, 'not_your_turn', 'It is not your turn');
      const moves = [...room.moves, body.move];
      const next = engine.replay(moves, room.first_seat);
      if (!next) throw badRequest('That move is not allowed');
      await tx.query('UPDATE rooms SET moves=$2, turn_started_at=now(), updated_at=now() WHERE code=$1', [c, moves]);
      if (next.winner !== null) await finish(tx, { ...room, moves }, next.winner, !ROOM_ENGINES[room.slug] ? 'move-limit' : next.winner === -1 ? 'draw' : 'four');
    });
    await broadcast(c);
    res.json({ ok: true });
  });

  /** Relay rooms (DEV-010): each player reports who won (seat, or -1 for a draw). Matching reports end the game; a mismatch is a disputed draw. */
  r.post('/rooms/:code/report', rateLimit('room-move', 240, 60_000), async (req, res) => {
    const u = requireUser(req);
    const c = parse(code, req.params.code);
    const body = parse(z.object({ winner: z.number().int().min(-1).max(1) }), req.body);
    await withTx(db, async (tx) => {
      const room = await load(tx, c, true);
      if (!room) throw noRoom();
      if (ROOM_ENGINES[room.slug]) throw badRequest('The server decides the result in this game');
      const seat = room.players.indexOf(u.id);
      if (seat < 0) throw new ApiError(403, 'forbidden', 'Spectators cannot report results');
      if (room.status !== 'playing') throw new ApiError(409, 'not_playing', 'The game is not in progress');
      const reports = [...(room.reports ?? [null, null])];
      reports[seat] = body.winner;
      await tx.query('UPDATE rooms SET reports=$2, updated_at=now() WHERE code=$1', [c, reports]);
      if (reports[0] !== null && reports[1] !== null) {
        if (reports[0] === reports[1]) await finish(tx, room, reports[0]!, 'agreed');
        else await finish(tx, room, -1, 'disputed');
      }
    });
    await broadcast(c);
    res.json({ ok: true });
  });

  r.post('/rooms/:code/leave', async (req, res) => {
    const u = requireUser(req);
    const c = parse(code, req.params.code);
    await withTx(db, async (tx) => {
      const room = await load(tx, c, true);
      if (!room) throw noRoom();
      const seat = room.players.indexOf(u.id);
      if (seat < 0) return;
      if (room.status === 'playing') await finish(tx, room, 1 - seat, 'left');
      else if (room.status === 'waiting') await tx.query("UPDATE rooms SET status='over', end_reason='closed', updated_at=now() WHERE code=$1", [c]);
    });
    await broadcast(c);
    res.json({ ok: true });
  });

  /** If the opponent has been disconnected for a while, the player who stayed can take the win (SOC-009). */
  r.post('/rooms/:code/claim', async (req, res) => {
    const u = requireUser(req);
    const c = parse(code, req.params.code);
    await withTx(db, async (tx) => {
      const room = await load(tx, c, true);
      if (!room) throw noRoom();
      const seat = room.players.indexOf(u.id);
      if (seat < 0 || room.status !== 'playing') throw new ApiError(409, 'not_playing', 'The game is not in progress');
      const opp = 1 - seat;
      const gone = lastSeen.get(`${c}:${room.players[opp]}`);
      if (connected(room, opp) || gone === undefined || Date.now() - gone < forfeitMs()) throw new ApiError(409, 'still_here', 'Your opponent may still come back. Wait a little longer.');
      await finish(tx, room, seat, 'disconnected');
    });
    await broadcast(c);
    res.json({ ok: true });
  });

  r.post('/rooms/:code/rematch', async (req, res) => {
    const u = requireUser(req);
    const c = parse(code, req.params.code);
    const started = await withTx(db, async (tx) => {
      const room = await load(tx, c, true);
      if (!room) throw noRoom();
      const seat = room.players.indexOf(u.id);
      if (seat < 0 || room.status !== 'over' || room.players.length < 2 || room.end_reason === 'closed') throw new ApiError(409, 'no_rematch', 'A rematch is not possible here');
      const votes = [...new Set([...room.rematch, seat])];
      if (votes.length < 2) { await tx.query('UPDATE rooms SET rematch=$2, updated_at=now() WHERE code=$1', [c, votes]); return false; }
      // Both agreed: new game, the other player starts.
      await tx.query("UPDATE rooms SET moves='{}', rematch='{}', winner=NULL, end_reason=NULL, status='playing', first_seat=1-first_seat, games_played=games_played+1, turn_started_at=now(), updated_at=now() WHERE code=$1", [c]);
      return true;
    });
    await broadcast(c);
    res.json({ started });
  });

  /** Round-trip check for the latency indicator. */
  r.post('/rooms/:code/ping', rateLimit('room-ping', 120, 60_000), (req, res) => {
    requireUser(req);
    res.json({ t: Date.now() });
  });

  r.get('/rooms/:code/events', async (req: Request, res: Response) => {
    const u = requireUser(req);
    const c = parse(code, req.params.code);
    const room = await load(db, c);
    if (!room || !familyOk(room, u)) throw noRoom();
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 2000\n\n');
    const sub: Sub = { res, userId: u.id };
    if (!subs.has(c)) subs.set(c, new Set());
    subs.get(c)!.add(sub);
    lastSeen.delete(`${c}:${u.id}`);
    const beat = setInterval(() => res.write(': keep-alive\n\n'), 15_000);
    req.on('close', () => {
      clearInterval(beat);
      subs.get(c)?.delete(sub);
      if (!subs.get(c)?.size) subs.delete(c);
      if (![...(subs.get(c) ?? [])].some((s) => s.userId === u.id)) lastSeen.set(`${c}:${u.id}`, Date.now());
      void broadcast(c);
    });
    await broadcast(c); // tell everyone (including this new stream) who is here
  });

  r.get('/me/rooms', async (req, res) => {
    const u = requireUser(req);
    const out = await db.query(`SELECT rr.code, rr.winner, rr.reason, rr.finished_at, rr.players, g.slug, g.title FROM room_results rr JOIN games g ON g.id=rr.game_id
      WHERE $1 = ANY(rr.players) ORDER BY rr.finished_at DESC LIMIT 20`, [u.id]);
    res.json({ items: out.rows.map((x) => ({ code: x.code, game: { slug: x.slug, title: x.title }, result: x.winner === -1 ? 'draw' : x.players.indexOf(u.id) === x.winner ? 'won' : 'lost', reason: x.reason, at: x.finished_at })) });
  });

  return r;
}
