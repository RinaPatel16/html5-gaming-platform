# Architecture & product decisions (ADRs)

Each decision is reversible unless stated. Format: context → decision → consequences → status.

## ADR-001 Modular monolith, TypeScript end to end (2026-12-11)
Context: charter §28 prefers a modular monolith and TypeScript stack. Decision: one Express 5 API with route modules per domain (auth, games, play, me, admin), Next.js portal, shared packages. Consequences: simple ops; boundaries enforced by folders, not services. Status: accepted.

## ADR-002 PostgreSQL instead of MongoDB (2026-12-11)
Context: charter §28 *prefers* MongoDB. The core of this product is a money-like reward ledger, idempotent score submission, per-day uniqueness rules and ranked queries. MongoDB was also not installable in the build environment (image registries blocked), so it could not be tested here. Decision: PostgreSQL 16 with JSONB for flexible fields (controls, replays, stats, config), `pg_trgm` for typo-tolerant search, generated `tsvector` for full-text. Consequences: ACID transactions and unique partial indexes give tested guarantees (concurrent duplicate submissions reward exactly once; one ranked daily attempt). Alternative kept open: the data layer is plain SQL in route/service modules; a Mongo adapter would need replacing those queries. Status: accepted; owner may overrule.

## ADR-003 Games on an isolated origin, sandboxed iframe (2026-12-11)
Decision: games are served from `GAMES_ORIGIN` (dev: :4100) with CSP `frame-ancestors <portal>`, `connect-src 'self'`; the portal embeds them with `sandbox="allow-scripts allow-same-origin allow-pointer-lock"` (same-origin refers to the games origin, needed for game-local storage). Production: a separate registrable domain with per-game subdomains (SEC-008) so third-party games cannot share storage. Session cookie is httpOnly; CORS allows only the portal origin; writes need a custom header. Status: accepted.

## ADR-004 Server-chosen seeds + replay verification for leaderboards (2026-12-11)
Decision: every run starts with `POST /game-sessions` (server picks the seed). Deterministic games submit a replay that the server re-simulates using the same `@h5/games-core` code; non-deterministic games are plausibility-checked (bounds, timing, minimum durations). Rejections are stored with an internal reason and shown neutrally. Consequences: strong integrity for 3 of 5 originals; third-party games default to `unverified` (personal only). Status: accepted.

## ADR-005 Guests are real users (2026-12-11)
Decision: guest play creates a `users` row (`kind='guest'`) with an httpOnly session. Registering upgrades the same row (keeps progress); logging in offers merge-or-discard. Status: accepted.

## ADR-006 In-memory rate limiting for now (2026-12-11)
Decision: fixed-window in-process limiter. Must move to Redis before running more than one API instance (FND-015). Status: accepted, tracked as tech debt.

## ADR-007 Plain CSS design tokens instead of Tailwind (2026-12-11)
Context: charter suggests Tailwind plus an original design system. Decision: CSS custom-property tokens and a small component stylesheet. Rationale: fewer dependencies, smaller CSS, easy theming (dark, Lite Mode, large text). Revisit if the component count grows. Status: accepted.

## ADR-008 Admin console inside the portal for the first slice (2026-12-11)
Context: charter §26 wants a separate secured admin app. Decision: ship `/admin` (noindex, API-enforced RBAC, audit log) now; split into `apps/admin` on its own origin with MFA before production (FND-016, ADM-007). Status: temporary.

## ADR-009 Working brand name "Joyloop" (2026-12-11)
Placeholder only, configurable via `NEXT_PUBLIC_BRAND_NAME`. Trademark/domain checks are pending (BUS-001). Status: provisional.

## ADR-010 Progress metric (2026-12-11)
Owner asked for % complete at each phase. Decision: % = requirements with status `Tested` ÷ all non-excluded requirements in `docs/requirements/REQUIREMENTS.csv`, reported overall and per phase by `scripts/req-stats.mjs`. It is a count, not effort-weighted: small P0 items and large P3 items count the same, so early percentages run ahead of remaining effort. Status: accepted.

## ADR-011 Owner decisions: brand, hosting, legal review, email (2026-12-11)
Decided by Rina (owner) on 2026-12-11:
- **Brand:** "Joyloop" (already the default `NEXT_PUBLIC_BRAND_NAME` / `BRAND_NAME`). Trademark and domain checks are still outstanding (BUS-001) and are needed before public launch.
- **Hosting:** localhost only until the whole project is complete. No production deployment, no hosting spend (OPS-001 stays open).
- **Legal review:** the owner will review the privacy, terms, cookie and community pages herself. Pages stay labelled "draft" until she signs them off (SEC-012).
- **Email:** the owner gave her own Gmail address as the temporary sender/contact. Implementation: a mailer that records every email in `email_outbox` (visible to admins at /admin) and delivers through SMTP only when `SMTP_URL` is set. Real delivery through Gmail needs a Gmail *app password* from the owner (`SMTP_URL=smtps://<gmail>:<app-password>@smtp.gmail.com:465`, `MAIL_FROM` = the same address). The address is kept in the local, git-ignored `.env`, not in the repository. Until then reset links are read from the admin outbox, which is enough for localhost.
Status: accepted.

## ADR-012 Re-phase items that only matter after localhost (2026-12-12)
Context: the owner decided the platform runs on localhost until the whole project is complete (ADR-011). Three Phase 2 items only pay off with real hosting, several instances or a design team:
- **FND-015 shared rate-limit/queue store (Redis):** a single local instance needs none; the limiter interface stays the same. Moved to Phase 6 (scale), together with OPS-002.
- **FND-016 separate admin app on its own origin with MFA:** the admin lives at /admin with server-side role checks, audit and reasons. A separate origin matters once the site is public. Moved to Phase 6 with ADM-007 (admin MFA).
- **UX-011 high-fidelity designs for every screen:** needs a designer and a design tool; the coded design system (DESIGN_SYSTEM.md) is the source of truth meanwhile. Moved to Phase 3, flagged for the owner.
- **FND-018 observability** is split: structured logs, request ids and an error-capture hook are done now; an external error tracker and trace exporter (FND-020) need a paid service and owner approval, Phase 6.
Status: accepted. Nothing was dropped; the register shows the new phases and reasons.

## ADR-013 Split seasonal challenges and web push out of Phase 3 (2026-12-13)
Context: TRN-003 asked for weekly, monthly and seasonal challenges; OPS-006 asked for in-app, email and push notices.
Decision:
- Weekly and monthly challenges ship in Phase 3. **Seasonal challenges** need seasons, which arrive with GAM-011 in Phase 4, so they are tracked as new **TRN-009** (Phase 4).
- In-app inbox and opt-in email digest ship in Phase 3. **Web push** needs an HTTPS origin and VAPID keys, which only exist once hosting is decided (ADR-011 keeps us on localhost), so it is tracked as new **OPS-010** (Phase 6).
- Quiet hours are in UTC until per-player time zones ship with localisation.
Nothing is dropped; both new rows stay in the register.

## ADR-014 Accounts and safety choices (2026-12-13)
- **Age gate (USR-017):** we ask only the year of birth, assume the younger possible age, and store an age band, not the year. Under-13s get a friendly "keep playing as a guest" screen; the answer is remembered for a day so it can't simply be retried. 13–15 accounts are hidden on public boards by default. Parental-consent accounts for under-13s are not offered (they would need verified parental consent; revisit with legal review SEC-012).
- **Email confirmation (USR-023):** reset links still go to unconfirmed addresses because receiving the link proves control of the inbox, and completing a reset confirms the address. Digest emails only go to confirmed addresses.
- **Two-step sign-in (USR-013/ADM-007):** TOTP built on Node crypto (no new dependency), secrets encrypted with a key derived from TOKEN_SECRET. Rotating TOKEN_SECRET therefore requires staff to re-enrol; noted in the ops runbook. Staff MFA is enforced when REQUIRE_STAFF_MFA=1 and by default in production; local development leaves it off so the dev admin keeps working.
- **Nonce CSP (SEC-011):** a nonce needs per-request rendering, so every page is now rendered on request instead of ISR. API responses are still cached by fetch; page performance is measured under PRF-002.
- **Security contact (SEC-014):** security.txt points to the on-site form rather than publishing the owner's personal email.

## ADR-015 Play and score-integrity choices (2026-12-13)
- **Server-revealed cards (SCR-013):** games that declare `server-reveal` get seed 0. Each flip goes through `POST /game-sessions/:id/reveal`, the server logs it, and the finished replay must equal that log exactly. Only Pair Bloom needs this today; new hidden-information games add a handler in `services/reveal.ts`.
- **Variants (PLY-021):** a variant is chosen at the first reveal (or by the replay at finish) and is fixed for daily, weekly/monthly and challenge runs: the game's default variant for shared-seed modes, the creator's variant for challenges. Older Pair Bloom runs were back-filled from their replay.
- **Integrity on boards (SCR-012):** replay-verified games rank only `verified` (and moderator `reviewed`) runs. Plausibility-only games (Reflex Lab, Prism Breaker) keep their own boards and say so; they are never mixed with verified games because boards are per game. Upgrading those two to input replay is still possible later.
- **Hint policy (PLY-020):** default stays "hinted runs are not ranked". Admins can switch a game to a per-hint penalty; the raw score is kept so the change can be audited.
- **Snapshots (SCR-009):** last week's board is snapshotted the first time anyone opens a weekly board in a new week (no scheduler yet). A reset always snapshots first.
- **Appeals:** only registered players can appeal (guests have no inbox to hear back). One appeal per run, within 30 days.
- **Picture-in-picture (PLY-013):** deferred. Moving a cross-origin iframe into a Document Picture-in-Picture window reloads it, which would end the run, and the API only exists in Chromium. Theatre mode ships now; PiP is tracked as new **PLY-032** (Phase 7) to revisit when games can resume from a save mid-run.
- **Controls (PLY-011):** the SDK applies remapped keys and left-handed layout for every game, so games need no changes; sensitivity is a 0.5–2× multiplier games may read (Prism Breaker does).

## ADR-016 New originals in Phase 3 (2026-12-13)
STU-007 lists ten further originals. Phase 3 ships three that exercise every integrity path: **Mine Meadow** (server-revealed and server-scored hidden information), **Orchard Merge** (seeded replay) and **Stack Four** (replay including a deterministic computer opponent). The other seven (Sudoku-style grid, word puzzle, bubble pop, endless runner, car dodge, noughts and crosses, chess/strategy) move to new **STU-014** (Phase 4), because a word puzzle needs a word list with a clear licence and the action games need a fixed-step input replay to be verifiable. STU-007 is marked Tested for the three shipped games with this split recorded; nothing is dropped.

## ADR-017 Admin modules split by the feature they manage (2026-12-13)
**Context.** ADM-008 lists 27 admin modules. Many manage features that do not exist yet (tournaments, subscriptions, ads, developer portal, tenants). Building empty screens for them would be simulated functionality, which the charter forbids.
**Decision.** ADM-008 covers the modules whose features exist in Phase 3 (see `docs/admin/ADMIN_MODULES.md`). The rest move, unchanged in intent, to ADM-010 (Phase 4), ADM-011 (Phase 5), ADM-012 (Phase 6) and ADM-013 (Phase 7), each built with its feature.
**Consequences.** Nothing is dropped; each later admin module is tested with the feature it manages.

## ADR-018 Community links wait for a moderated space (2026-12-13)
**Context.** CMP-005 asks for community links (for example Discord) and a code of conduct. Creating a public Discord server or social accounts is an external action that needs the owner, and an unmoderated space would contradict our safety-by-default position.
**Decision.** The code of conduct ships now (CMP-005, `/guidelines`). The community space moves to new CMP-007 in Phase 4 (Multiplayer & Community), to open only with named moderators and owner approval.
**Consequences.** No placeholder or dead community link appears on the site.

## ADR-012: Family profiles are credential-less managed profiles; handoff never moves a player login (2026-12-17)
Child profiles (UX-008) are `kind='guest'` users with `managed_by` set to the parent. Using the guest kind means every feature that needs a full account (friends, forums, groups, media, reviews) is closed to children without extra checks, and their scores show only as an anonymous name. Under-13s can exist only as managed profiles (database constraint); self-registration stays 13+. Shared family devices (PLY-027) use a separate revocable device cookie; the parent's own profile is reached only with a PIN. QR handoff (PLY-028) moves a guest's progress only to a browser with no session (the code is the guest's only key); a registered player's handoff never signs another browser in. Deep-linked levels start only in practice and only at levels already reached, so ranked scores stay comparable.

## ADR-019 Games site allows WebAssembly, blob: scripts and workers (2026-12-26)
**Context:** Unity WebGL starts its framework script from a blob: address and compiles WebAssembly; Construct and other engines use workers. The games site's policy (`script-src 'self'`) blocked these, so no Unity build could run. A test with a stand-in build showed the block.
**Decision:** `script-src 'self' blob: 'wasm-unsafe-eval'` and `worker-src 'self' blob:` on the games origin only. Inline scripts, JavaScript eval (`'unsafe-eval'`) and requests to other sites stay blocked; the portal's own policy is unchanged.
**Why it is safe enough:** blob: scripts and WebAssembly can only be made by code that is already in the checked build and running on the separate, sandboxed games origin, which never gets portal tokens.
**Also:** the SDK sends GAME_HELLO when it starts and hosts answer with the current HOST_INIT, so engines that create the SDK after the page has loaded still get their session.
