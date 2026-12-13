# Catalogue API load test (PRF-003)

Run: 2026-12-13T10:54:05.489Z · 25 virtual users · 30 s · target http://localhost:4000/api/v1
Machine: 4 × Intel(R) Xeon(R) Processor @ 2.10GHz, Node v22.23.5. API, database and load generator on the same machine (development build of the API via tsx, no CDN or cache in front).

| Endpoint | Requests | p50 ms | p95 ms | p99 ms |
|---|---:|---:|---:|---:|
| GET /games | 3367 | 13.8 | 23.4 | 29.8 |
| GET /games (filtered) | 3365 | 13.9 | 23.5 | 30.1 |
| GET /games/:slug | 3365 | 23.3 | 35.9 | 43.8 |
| GET /home | 3359 | 123.0 | 158.6 | 196.0 |
| GET /categories | 3362 | 13.7 | 23.3 | 28.8 |
| GET /search/suggest | 3366 | 28.0 | 44.2 | 54.4 |
| **All** | **20184** | **20.0** | **130.6** | **154.4** |

Throughput 672.8 requests/s · errors 0 · budget p95 < 300 ms: **PASS**

These are lab numbers for this machine. Re-run on the chosen production hosting (OPS-001) before launch.
