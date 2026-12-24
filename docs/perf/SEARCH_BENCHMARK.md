# Search benchmark (SRC-013)

Run on 2026-12-24 in the development container (shared CPU) with:

```
MEILI_URL=http://localhost:7700 MEILI_KEY=... npx tsx apps/api/scripts/search-bench.ts 5000 20000 50000
```

The script builds a scratch database (`h5bench`), adds synthetic published games (made-up word titles, short
descriptions and tags), and times the real `GET /api/v1/games?q=...&limit=24` endpoint end to end: 40 queries
(15 exact titles, 15 with a swapped-letter typo plus another title word, 10 single common words), each 3 times.
"Top 5" counts the 30 title queries whose game was in the first five results. Meilisearch v1.12 ran in Docker on
the same machine. Synthetic titles say how search scales; they say little about relevance on real titles.

| Games | Engine | p50 ms | p95 ms | max ms | Top 5 | Full reindex |
|---|---|---|---|---|---|---|
| 5,000 | Postgres (full text + trigram) | 48.1 | 65.5 | 69.7 | 30/30 | n/a |
| 5,000 | Meilisearch | 52.7 | 65.6 | 68.7 | 30/30 | 0.6 s |
| 20,000 | Postgres | 170.5 | 235.5 | 269.0 | 30/30 | n/a |
| 20,000 | Meilisearch | 57.8 | 66.0 | 70.5 | 30/30 | 2.0 s |
| 50,000 | Postgres | 391.0 | 551.5 | 608.7 | 30/30 | n/a |
| 50,000 | Meilisearch | 63.4 | 68.4 | 71.1 | 30/30 | 4.8 s |

A first run with Meilisearch's default typo settings found 25 to 26 of 30; titles have short words, so the adapter now
allows one typo from 4 letters (the default is 5). The table is the second run.

## Decision

- Keep Postgres search (the default) while the catalogue is under about 10,000 games: at 5,000 it is as fast as
  Meilisearch and needs nothing else to run.
- Switch on Meilisearch (`SEARCH_ENGINE=meilisearch`, `MEILI_URL`, `MEILI_KEY`) before about 15,000 to 20,000 games,
  where Postgres search passes the 200 ms p95 budget. Meilisearch stayed under 70 ms p95 up to 50,000.
- Running Meilisearch in production is a hosting cost and needs the owner's approval, like any other service.

## How the switch works

The engine only returns candidate game ids in relevance order. Publishing status, rights by country, white-label and
school-site scope, and every other filter still run in SQL, so an engine can never show a game the player is not
allowed to see. A game hidden after the last reindex is still filtered out. If the engine fails or times out (800 ms),
that request falls back to Postgres search. The index is rebuilt at start-up and every 10 minutes.
