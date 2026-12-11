import pg from 'pg';
import request from 'supertest';
import type { Express } from 'express';
import { glowworm } from '@h5/games-core';
import { createApp } from '../src/app';
import { migrate } from '../src/migrate';
import { seedCatalogue } from '../src/seed';

export const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@localhost:5432/h5test';

export async function setup(): Promise<{ pool: pg.Pool; app: Express }> {
  process.env.H5_DISABLE_RATE_LIMIT = '1';
  const pool = new pg.Pool({ connectionString: TEST_DB, max: 10 });
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(pool);
  await seedCatalogue(pool);
  return { pool, app: createApp(pool) };
}

/** A logged-in agent: Bearer token so CSRF header isn't needed (cookie flows are tested separately). */
export async function guest(app: Express) {
  const res = await request(app).post('/api/v1/auth/guest').set('x-h5-client', 'web').expect(201);
  return { token: res.body.token as string, id: res.body.user.id as string };
}

export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Make a started session look older so minimum-duration checks pass without sleeping. */
export async function age(pool: pg.Pool, sessionId: string, ms: number) {
  await pool.query(`UPDATE game_sessions SET started_at = started_at - ($2 || ' milliseconds')::interval WHERE id=$1`, [sessionId, String(ms)]);
}

/** Plays Glowworm deterministically with a greedy bot and returns a genuine replay. */
export function playGlowworm(seed: number, maxTicks = 2000) {
  const s = glowworm.createGlowworm(seed);
  const turns: [number, glowworm.Dir][] = [];
  const opp: Record<glowworm.Dir, glowworm.Dir> = { U: 'D', D: 'U', L: 'R', R: 'L' };
  const vec: Record<glowworm.Dir, [number, number]> = { U: [0, -1], D: [0, 1], L: [-1, 0], R: [1, 0] };
  while (s.alive && s.tick < maxTicks) {
    const h = s.body[0]!;
    const prefs: glowworm.Dir[] = [];
    if (s.orb.x > h.x) prefs.push('R'); if (s.orb.x < h.x) prefs.push('L');
    if (s.orb.y > h.y) prefs.push('D'); if (s.orb.y < h.y) prefs.push('U');
    prefs.push(s.dir, 'U', 'D', 'L', 'R');
    const safe = (d: glowworm.Dir) => {
      const nx = h.x + vec[d][0], ny = h.y + vec[d][1];
      return d !== opp[s.dir] && nx >= 0 && ny >= 0 && nx < 20 && ny < 20 && !s.body.slice(0, -1).some((p) => p.x === nx && p.y === ny);
    };
    const want = prefs.find(safe) ?? s.dir;
    const turn = want !== s.dir ? want : undefined;
    if (turn) turns.push([s.tick, turn]);
    glowworm.stepGlowworm(s, turn);
  }
  // Run out the replay until death so the replay is complete.
  return { score: s.score, replay: { turns, ticks: s.tick }, minDurationMs: glowworm.replayGlowworm(seed, { turns, ticks: s.tick }).minDurationMs };
}
