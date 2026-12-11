# Handover

## Run locally
1. Postgres 16 running; `cp .env.example .env` and set DATABASE_URL and TOKEN_SECRET.
2. `pnpm install && pnpm --filter games build && pnpm db:migrate && pnpm db:seed`
3. `pnpm dev:api` (API :4000, games origin :4100) and `pnpm dev:web` (:3000).
4. Optional dev admin: set DEV_ADMIN_EMAIL / DEV_ADMIN_PASSWORD before seeding (never in production).

## Tests
`pnpm test` (unit + API integration; API needs a test DB), `pnpm test:e2e` (needs the stack running), `pnpm req:stats`.

## Where things are
See ARCHITECTURE.md, DECISIONS.md, PROJECT_STATE.md, requirements/REQUIREMENTS.csv.
