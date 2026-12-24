import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type pg from 'pg';
import { setup } from './helpers';
import { parseQuery } from '../src/services/nlsearch';

let pool: pg.Pool; let app: Express;
beforeAll(async () => { ({ pool, app } = await setup()); });
afterAll(async () => { await pool.end(); });
const cats = [{ slug: 'puzzle', name: 'Puzzle' }, { slug: 'word', name: 'Word' }, { slug: 'maths', name: 'Maths' }, { slug: 'card', name: 'Card' }];

describe('SRC-012: natural-language search', () => {
  it('parses plain requests into catalogue filters, each with the words it came from', () => {
    const p = parseQuery('relaxing 5 minute games', cats);
    expect(p.filters).toEqual({ maxMinutes: '5', mood: 'relax' });
    expect(p.chips.map((c) => c.from)).toEqual(['5 minute', 'relaxing']);
    expect(p.confidence).toBe('all');
    expect(parseQuery('quick word games for my phone', cats).filters).toEqual({ maxMinutes: '5', device: 'mobile', category: 'word' });
    expect(parseQuery('colour blind friendly one handed puzzles', cats).filters).toEqual({ accessibility: 'one-hand,colour-friendly', category: 'puzzle' });
    expect(parseQuery('games for kids', cats).filters).toEqual({ ageMax: '7' });
    expect(parseQuery('two player card games', cats).filters).toEqual({ players: 'multi', category: 'card' });
  });
  it('leaves names and unknown words as a text search, and never invents filters', () => {
    expect(parseQuery('glowworm', cats)).toMatchObject({ filters: {}, rest: 'glowworm', confidence: 'none' });
    expect(parseQuery('hard prism', cats)).toMatchObject({ filters: { difficulty: 'hard' }, rest: 'prism', confidence: 'some' });
    expect(parseQuery('999 minute games', cats).filters.maxMinutes).toBe('240');
  });
  it('the parse endpoint uses the live categories, and the parsed filters find real games', async () => {
    const p = (await request(app).get('/api/v1/search/parse?q=relaxing%20puzzle%20games').expect(200)).body;
    expect(p.filters).toMatchObject({ mood: 'relax', category: 'puzzle' });
    const games = (await request(app).get(`/api/v1/games?${new URLSearchParams(p.filters)}`).expect(200)).body.items as { moods: string[]; categories: string[] }[];
    expect(games.length).toBeGreaterThan(0);
    expect(games.every((g) => g.moods.includes('relax') && g.categories.includes('puzzle'))).toBe(true);
    await request(app).get('/api/v1/search/parse').expect(400);
  });
});
