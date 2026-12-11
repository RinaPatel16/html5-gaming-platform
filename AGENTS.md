# AGENTS.md: rules for AI agents and contributors

1. **Charter first.** `HTML5_Gaming_Master_AI_Prompt_V3.md` (project files) is the standing charter. `docs/PROJECT_STATE.md` says where we are; `docs/requirements/REQUIREMENTS.csv` is the single source of truth for requirements. Never delete a requirement: change its status and record why.
2. **Inspect before changing.** Read the relevant code and docs; do not recreate or overwrite working features.
3. **Status honesty.** `Tested` means an automated or recorded test exercised the acceptance criteria and passed. `Implemented` means built but not fully tested. Never mark something Tested without a test ID. Never fabricate metrics, ratings, play counts, competitor facts or test results.
4. **Approval boundaries.** Owner approval is required before spending money, buying services, accepting agreements, deploying to production, enabling monetization, or any irreversible external change.
5. **Scope rules.** No real-money gaming, wagering, cash prizes, loot boxes or paid randomized rewards. No copying competitor art, brands, text or code. No recreations of specific existing games.
6. **Security invariants.** Games run cross-origin in a sandboxed iframe and never receive portal tokens. Browser scores are untrusted until verified. Every admin write is audited with a reason. Rewards go through the idempotent ledger.
7. **Definition of done.** Acceptance criteria documented; UI + API functional; validation/auth correct; responsive/accessible; tests executed and passing; docs (`PROJECT_STATE`, `TASKS`, `CHANGELOG`, register) updated.
8. **Before you finish a session.** Run typecheck and the affected test suites, run `node scripts/req-stats.mjs`, update `docs/PROJECT_STATE.md` and `docs/PROGRESS.md`.
9. **Conventions.** TypeScript strict; Zod at API boundaries; SQL in migrations (never edit an applied migration, add a new one); small commits with clear messages.
