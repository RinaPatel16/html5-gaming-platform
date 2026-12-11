# Deployment

Status: **localhost only** by owner decision (ADR-011) until the project is complete. Production deployment still requires owner approval (charter §2).

Planned shape: web (Next.js standalone), api (Node), games static origin on a separate domain, managed Postgres 16. Files: `infrastructure/docker/*` (untested), `.github/workflows/ci.yml`.

Pre-deploy checklist: RELEASE_CHECKLIST in QA_CHECKLIST.md; secrets via platform secret store; TOKEN_SECRET ≥ 32 bytes; SEED_ON_START=0 in prod; separate games domain with its own CSP.
