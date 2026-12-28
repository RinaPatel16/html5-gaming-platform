import { readFileSync } from 'node:fs';
import request from 'supertest';
import { expect, it } from 'vitest';
import { config } from '../src/config';
import { createGamesApp } from '../src/gamesServer';

it('the static games site in render.yaml sends the same protections as the games server', async () => {
  const yaml = readFileSync(new URL('../../../render.yaml', import.meta.url), 'utf8');
  const inFile = (path: string) => Object.fromEntries([...yaml.matchAll(/- \{ path: (\S+), name: ([\w-]+), value: "?(.+?)"? \}/g)].filter((m) => m[1] === path).map((m) => [m[2]!.toLowerCase(), m[3]!]));
  const app = createGamesApp();
  const all = inFile('/*');
  const page = (await request(app).get('/vault.html').expect(200)).headers;
  expect(Object.keys(all)).toHaveLength(5);
  for (const [name, value] of Object.entries(all)) {
    // The live site has no local certification harness, and its own address instead of the local one.
    const served = String(page[name]).replace(` http://127.0.0.1:${config.certPort}`, '').replace(config.webOrigin, 'https://playjoyloop.onrender.com');
    expect(value, name).toBe(served);
  }
  const sw = (await request(app).get('/sw.js')).headers;
  for (const [name, value] of Object.entries(inFile('/sw.js'))) expect(sw[name], name).toBe(value);
});
