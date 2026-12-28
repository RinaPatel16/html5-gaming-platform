# Changelog

## Unreleased (free one-server hosting)
- Production setup for one Oracle Always Free (Arm) server: `infrastructure/production/` with a guided `setup.sh`, automatic HTTPS, nightly backups with an off-server copy, restore, update and admin recovery. Tested end to end by `test/run.sh`, in CI on Arm. Not deployed.
- Free setup without a card: `render.yaml` and `infrastructure/render/` run the website and API in one Render service, the games as a static site, and Postgres on Neon. Tested in CI, including WebKit. Not deployed.
- Fix: the API stopped when the database closed an idle connection (a restart, or a hosted database going to sleep).
- Admin accounts for production are made on the server with a random password (`apps/api/src/services/createAdmin.ts`), and an existing account is taken over safely.
- Fix: text typed in the search box before a page had finished loading was wiped, so no suggestions appeared (seen in WebKit CI).
- Fix: a wrong `SMTP_URL` stopped emails and wrote its value, the mail key, into the server log. The API now refuses to start with a clear message that doesn't repeat it, and logs emails it couldn't deliver.
- Fix: a live room's board could stay blank when the game loaded faster than the page around it, as on a busy device (seen in WebKit CI). The game player and the developer inspector had the same gap.

## Unreleased (developer kits)
- Unity and Construct kits in the developer academy: a Joyloop WebGL template, plugin and component for Unity; a main script and the SDK as a module for Construct 3. Both are certified in stand-in builds that load like real exports; the guides say they have not been tried with a real export yet.
- The games site now lets builds compile WebAssembly and run blob: scripts and workers, which Unity and other engines need. Inline scripts, JavaScript eval and outside requests are still blocked.
- The SDK says hello when it starts, and the platform answers by sending the session again, so engines that start after the page has loaded no longer miss it.
- The SDK is also published as a module (h5-sdk-v1.mjs).
- Fix: fields and buttons typed into or pressed before a page had finished loading lost their input (seen in WebKit: a sign-in and a level name arrived empty). Page controls now stay disabled until the page is ready; links work straight away.
- Fix: the swipe feed scrolls only itself (it used to move the whole page and slide the card under the header), and Play works on any card.
- Fix: content scrolled into view lands below the sticky header (WCAG 2.4.11).
- Fix: "Send a test" for push notifications now arrives during quiet hours too, because the player just asked for it.

## Phase 8: innovation
- Plain-language search (SRC-012): "relaxing puzzle games" is read into filters shown as chips under "We read this as"; each chip says which words it came from and can be removed; "search exactly" turns it off.
- Play Concierge (/concierge, INN-001): describe what you feel like playing and get real catalogue games with the reason for each. If nothing fits, it says which condition it dropped; if it can't tell, it says so. Rule-based, no AI service.
- Yearbook (/yearbook, INN-002, opt-in), skill journey (/journey, INN-003) from verified scores, a coach tip after practice runs only (INN-009), and help when stuck (PLY-031: how-to and an easier variant, only if the player turns it on).
- Replays (/replays, INN-010): private until shared; a shared link shows the verified run. Portable profile codes (INN-008) that partners read through the partner API and players can revoke.
- Phone as controller (SOC-010): the big-screen player shows a QR code; one phone pairs and its buttons play the game.
- Co-play recommendations (REC-003): trained daily, used only when there is enough data and they beat most-played. Licensed retro collections (DIS-027, /retro), swipe feed (DIS-042, /swipe), React Native readiness (PRF-006, docs/mobile/REACT_NATIVE.md).
- Fix: changing one field of a collection no longer resets its visibility, sort and kind.
- Fix: two shop purchases at the same moment could deadlock on the player row (found by CI); coin spending now takes a lock that does not clash with the purchase rows.

## Phase 7: global reach
- Publisher portal (flag 'publisher-portal', off): businesses sign up, try everything with sandbox keys, and get live keys once staff verify them. They pick games whose rights allow distribution (developers opt in per game), list the sites allowed to embed, and get embed code, QR launch codes, signed webhooks and daily counts. Partner API for the catalogue and counts, with per-key limits. Integration guide at /publishers/docs.
- Embeds: one game or a publisher's whole list, framed only by that publisher's allowed sites. TV mode (/tv) for remotes and keyboards and kiosk mode (/kiosk) for shared screens, which resets after 3 idle minutes.
- Languages: English, Hindi, Gujarati, Arabic (right to left), Spanish, French and Portuguese at /hi/..., /ar/... and so on. The header, navigation and footer are translated; page bodies are still English and marked so. A footer selector remembers the choice. Every page has hreflang links and a canonical in its own language; the sitemap lists the language versions. Game pages list the languages a game is in; staff set them.
- White-label sites (I18N-002): an admin-managed site per host with its own name, colours, default language and game list; the API and games accept the site's address; colours must pass a contrast check. Game reskins (CMP-004) through the SDK, shown in Prism Breaker. CMS pages per language at /info/<page> (ADM-013).
- Phone sign-in (USR-011, flag phone-login, off): verify a phone, then sign in with a text code. Test SMS provider only.
- Partner sign-in and carrier billing (I18N-003): signed one-time partner assertions per site; a test mobile-billing option on the Premium test checkout (flag carrier-billing, off).
- Educator programme (UX-010, flag educator-programme, off): educator applications checked by staff, classes with a join code, learners by nickname, a plays and best-score report.
- School sites (CMP-003): a white-label site kind for schools that ask for one. Only all-ages games; chat, rooms, friends, forums, community, player-made content, reviews, shopping, Premium and ads are closed; not listed by search engines; goes live only with the school's agreement reference.
- Search engine option (SRC-013): Meilisearch can serve search for a large catalogue, with Postgres as the default and the fallback. Benchmark at 5,000, 20,000 and 50,000 games in docs/perf/SEARCH_BENCHMARK.md.
- Publishing bridge (CMP-002): the SDK can run a game outside Joyloop and report its lifecycle to the hosting page (documented `joyloop-bridge/1` messages); `node scripts/export.mjs <game>` in games/ packages a build.
- Picture-in-picture (PLY-032): canvas games have a pop-out button where the browser supports it; the run keeps going.

## Phase 6: developer platform
- Scale and operations (all optional on localhost): with REDIS_URL set, rate limits are shared across API instances, live-room messages reach every instance, and scheduled jobs (billing, daily rights, provider sync, push delivery) run once per interval through BullMQ; errors and request traces can go to any OpenTelemetry collector (OTEL_EXPORTER_OTLP_ENDPOINT), with route patterns only and no personal data.
- Web push notifications: players turn push on per browser in notification settings; per-type preferences and quiet hours apply, payloads are encrypted, only real push services are accepted, and dead subscriptions are removed.
- Separate admin site: with ADMIN_ORIGIN set, staff tools in the API only answer the admin site, and a web instance started with ADMIN_SITE=1 serves only staff pages and sign-in.
- Developer portal (flag 'developer-portal', off): adult developer sign-up with draft terms, public profiles with a staff-verified badge, look-alike and official-sounding names refused; studios with roles and password-confirmed ownership transfer.
- Build pipeline: zip upload with size, file and zip-bomb limits; file checks (paths, types, disguised executables, outside scripts, miner and EICAR patterns); certification in headless Chromium (SDK handshake, errors, outside requests, 360 px fit, load size); human review with rights and content gates, fixed rejection reasons with advice, appeals to a second reviewer, resubmission cooldown and daily limits.
- Release: owner previews and expiring playtest links (practice only, no rewards), staged rollout to 5–100% of players with automatic stop when loads fail, release history and rollback, load health per build. Game pages show the studio and its AI-use statement.
- Admin: developer accounts (verify, suspend), build review queue, appeals.
- Developer services through the SDK (the game never gets a portal token): signed per-game identity tokens that a developer's server checks with a server key; per-player game data with quotas (in the data export, deleted with the account); relay rooms for developer multiplayer games where both players must agree on the result; developer analytics with small numbers hidden, also as an API.
- SDK inspector at /developers/inspector: frames a local build, logs and validates every message, simulates the host, ads, identity, data and failures, and checks runs.
- Community: devlogs (screened, sent to game followers, reportable, moderated); game jams with trust-weighted votes from players who played, results hidden until enough votes, no cash prizes; featured verified developers on the home page; creator collections; AI-use labels on every card and game page (our originals say AI-assisted); a public quality score shown only with enough data.
- Testing tools: community review by trusted reviewers who played the build (advice only; staff decide); audience tests with opted-in playtesters aged 16+; thumbnail A/B tests that report a winner only when the difference is significant.
- Developer academy at /developers/academy: build rules, SDK reference, plain JavaScript and Phaser starter games (both pass file checks and certification in the tests), and Construct and Unity WebGL guides marked as not yet tested with those tools.
- Certification now also fails games that call the SDK before the session starts, because the player ignores those messages.
- Create: a Prism Breaker level editor and a mini game maker with catch and quiz templates. Creations are settings, never code, and are checked again by the game when it loads. They stay private until shared; shared ones wait for a moderator, who decides with a reason the author sees. Public creations can be reported, and three reports take one out of view. Players under 16 can make and play their own but not share them; child profiles don't play other players' creations. Runs are practice only, never ranked or rewarded.
- Store (flag 'marketplace', off; test payments only): studios list released games and asset packs at a fixed price or pay what you want with a minimum; themed studio storefronts; staff-made bundles across studios with shares that add up to 100%; versioned revenue-share contracts the studio owner accepts; every sale split under the contract in force, refunds reversed, settlement into payouts after a hold, approved by a second admin and marked paid only in test mode. Paid games must be owned to play. Adults only for paid items.

## 0.7.0 (2026-12-24): Phase 5 (monetization framework, all off by default)
- Provider operations: sync history and versions with restore, link health checks with automatic quarantine, licence records with territories and dates enforced on every listing and game start, quality reports, publisher-ads badge.
- Ads (flag 'ads'): our own house ads only, labelled; banner, native, between-run interstitial and opt-in rewarded ads (+20 XP after watching, at most 3 a day, never for clicks). No ads for under-16s, child profiles, ad-free players, games with publisher ads, or where the licence forbids them. Separate ad-consent choice; caps; invalid-traffic flags; reconciliation against network numbers.
- Premium (flag 'subscriptions'): plans seeded without a price; test payment provider with signed webhooks; renewals, 3-day grace on failed payment, cancel and resume, receipts by email and on the page, refunds. Benefits enforced: ad-free, 6 save slots, premium cosmetics, detailed stats, Premium games. Contracts register and revenue reconciliation for admins.
- Coins and shop (flags 'coins', 'item-shop', 'gifting'): coins earned from quests only (never bought, sold or cashed out), shop with fixed contents, streak shields, gifts between friends, money purchases through the test provider with refund take-back.
- Sponsored events need a signed sponsor contract and a second admin's approval.
- Sweepstakes (CMP-006) not built: deferred for a legal review.
- Fix: a family profile's bedtime could not be cleared.

## 0.6.0 (2026-12-17): Phase 4
- Seven new originals: Number Garden, Word Weave (project-owned word list), Pop Drift, Trail Runner, Lane Dodge, Cross and Ring, Tower Tactics. Every one is verified by server replay; design docs added.
- Multiplayer and community: friends and presence, rooms and quick match, live room updates, events, seasons, tournaments, rankings, forums, reviews, polls, feature ideas, moderation queue, teams and clubs, follows, upcoming games and wishlists, screenshot and clip sharing (moderated, metadata stripped from pictures).
- Family: child profiles (under-13, no own login), parent PIN, shared devices, daily time limits, family rooms. Level deep links (practice only) and QR handoff between devices.
- Game of the Day (fair daily rotation, staff pins), daily trivia and facts with two-person review, player playlists with link sharing and remix, Performance Lab page with measured sizes and real load stats.
- Innovation register: hypothesis, measure and experiment for each Phase 4 idea; which ones are built and which are documented only.

## 0.5.0 (2026-12-13): Phase 3
- Three new originals: Mine Meadow (server-revealed, server-scored), Orchard Merge, Stack Four (computer replayed on the server). Design docs and IP roadmap.
- Play integrity: server-revealed cards, variants with their own boards, board resets with snapshots and history, hint policy, score review and removal, player appeals.
- Player: 3 save slots with export/import, control remapping, left-handed layout, sensitivity, theatre mode, back-button guard, offline vault.
- Consented first-party analytics, admin dashboard, A/B experiments with automatic guardrail stop.
- Support centre with structured bug reports; admin support queue.
- Admin: players and staff (suspend with reason, roles, last-admin protection), health view, bulk changes, CSV exports, trash with restore, settings history and rollback. Later admin modules split by phase (ADR-017).
- Game guides for all 8 games, double opt-in newsletter, press kit, code of conduct (ADR-018), launch plan, demand experiments plan.
- Backups and restore scripts, Web Vitals budget test, load test, disaster recovery doc.
- Fixes: restore works across pg_dump versions; home banners render on the server (no layout shift).

## 0.4.0 (2026-12-12): Phase 2 complete
- Cloud saves in games, with a choice when two devices conflict; Challenge Links with their own boards.
- Independent security review: fixes for 2 high, 3 medium and 9 low findings (docs/SECURITY_REVIEW.md).
- Admin can edit homepage sections, categories and badge rules; per-game progress reset.
- Provider import pipeline (flag-gated, drafts only, licence needed to publish); structured logs; Dependabot.
- E2E tests on Chromium, Firefox and WebKit in CI.

## 0.3.0 — 2026-12-11
- Forgotten password (emailed single-use link), signed-in password change, email outbox with optional SMTP, admin outbox view.
- Owner decisions recorded (ADR-011).

## 0.2.0 — 2026-12-11
- Five original games, sandboxed games origin, SDK protocol v1 + host bridge.
- Next.js portal: discovery, search, categories, A–Z, daily hub, leaderboards, profile, auth, admin, SEO, preferences.
- API: accounts, sessions, verification, rewards ledger, saves, reports, flags, audit, OpenAPI.
- Playwright E2E + axe accessibility checks; CI workflow; Docker files.
- Requirements register (376 rows), competitor research (60 platforms), ADRs 001–010.

## 0.1.0 — 2026-12-10
- Monorepo foundation, SDK protocol, shared game logic, API skeleton (60 tests).
