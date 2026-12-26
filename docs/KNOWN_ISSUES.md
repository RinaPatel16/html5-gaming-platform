# Known issues and blockers

## Owner decisions (answered 2026-12-11, ADR-011)
1. Brand: **Joyloop**. Trademark/domain check and branding work deferred by owner until the product is complete (BUS-001, 2026-12-12).
2. Email: owner's Gmail as temporary sender. Real delivery needs a Gmail app password; until then emails appear in the admin outbox.
3. Hosting: **localhost only** until the project is complete.
4. Legal review: **owner** reviews the policy pages; they stay marked draft until signed off.
5. Prior competitor workbook: received 2026-12-12 and reconciled; all 84 features mapped (RES-008 closed).
6. CMP-007 (official community space such as Discord): needs the owner to create the server and accounts and name moderators. Nothing is built until then.
7. Phase 0 sign-off: RISK_REGISTER reviewed by owner 2026-12-12 (risks to be worked after product completion); BUSINESS_MODEL, research/COMPETITOR_ANALYSIS and PRD still with owner.

8. Monetization (Phase 5) is built but every part is off. Switching any of it on needs the owner: Premium prices, the payment provider and its agreement (only a test provider exists, refused in production), any ad network (only house ads exist), and whether coins, the shop and gifting go live. BUSINESS_MODEL.md is not yet confirmed by the owner, so its choices are treated as unconfirmed.
9. CMP-006 sweepstakes and prize promotions: deferred until a legal review.

## Technical
- WebKit in CI is flaky in timing-heavy browser tests: "player creations" (did not reach the saved page in time, 2026-12-24 and run 51902897596) and "live room" (a Stack Four column button timed out, run 51906689406). Chromium and Firefox pass, and so does WebKit in other runs (e.g. 51595432902). Not yet investigated; it needs a WebKit run with traces.
- Developer academy: the Unity and Construct kits are tested with stand-in builds only. A build made in the Unity Editor and a project exported from Construct 3 still need to be tried (both editors need an account or licence, and their sites are not reachable from the build environment). The Unity C# component has not been compiled.
- Phase 8: the Play Concierge and the coach use rules over catalogue metadata, not an AI model; adding one needs the owner (cost, provider terms). Replays show the verified result and a summary, not an animated playback. Phone controller: one phone per screen, and the screen and phone must reach the same API (the live bus works across instances only with Redis). Co-play recommendations need at least 50 players who allow personalisation before they can switch on. The retro page is empty until real licences are signed. React Native: tested in an Android WebView profile in Chromium with a stand-in app bridge, not on a device or in a built app. Partner profile reads use the existing catalogue:read key scope.
- Publisher portal: the publisher terms are a draft for legal review, like the developer terms; revenue sharing and settlement reports for partners are not built (they need the owner's commercial terms). Embed and QR counts are reported by the embedding page and are not verified. TV mode has been checked with a keyboard in a desktop browser only, not on a real smart TV.
- Languages (Phase 7): the Hindi, Gujarati, Arabic, Spanish, French and Portuguese text is a first draft and needs review by native speakers before launch. Only the site shell is translated; page bodies, game text, emails and API messages are English. Links inside page bodies go to English addresses and are sent on to the saved language by a redirect.
- Without REDIS_URL (the localhost default), rate limits, live-room presence and scheduled jobs are per API instance. Run Redis before running more than one instance.
- Error and trace export works with any OpenTelemetry collector; picking a hosted tracker (Sentry, Grafana Cloud or other) is an owner decision because it may cost money.
- Web push needs an HTTPS site and VAPID keys in the environment in production (dev keys are generated locally). Headless Chromium has no push service, so the E2E uses a local stand-in service; a real browser and push service have not been tried yet.
- The separate admin site is a second instance of the web app with ADMIN_SITE=1 rather than its own codebase. The API check and the redirects were checked locally; the admin site's own domain comes with hosting.
- Buying coins is deliberately refused; the data model keeps earned and purchased coins apart in case a legal review ever allows it.
- Ad frequency caps are enforced on the server only for players who opt in to ad linking; for others the browser keeps a gap between interstitials.
- Docker compose checked locally on 2026-12-24 (see TEST_REPORT). The images are for local development, not production.
- Locally, E2E runs only on Chromium (desktop + mobile emulation); Firefox and WebKit run in CI.
- Offline vault E2E: full offline visit tested on Chromium; on Firefox the test checks the caches instead (Playwright's offline mode also blocks service-worker responses there); skipped on WebKit (service workers on http://localhost); Web Vitals budget test is Chromium-only (LCP/CLS entries).
- Suspended players' existing leaderboard entries stay visible; staff can remove individual scores.
- Newsletter campaigns cannot be sent until an email provider is approved; signups and confirmations work locally through the outbox.
- Dependabot npm updates failed on their first run (GitHub Actions updates work; 4 Dependabot PRs for action versions are open and not merged).
- Developer builds: malware scanning is pattern-based (executables, miners, EICAR, outside scripts); a real antivirus engine (for example ClamAV) needs a hosting decision. Unreleased builds are served from the games origin at an unguessable address so reviewers and certification can open them.
- Developer terms are a draft (version draft-2026-12) waiting for legal review; the developer portal stays off until the owner approves them.
- The Construct and Unity WebGL guides in the developer academy have not been tried with real exports from those tools.
- A thumbnail test's winning image is replaced if the developer releases a new build with its own thumbnail.
- Trust scores and the quality score use simple fixed weights; they have not been tuned on real players yet.
- Player creations: the result screen after a creation run says "Personal best" with that run's score; creation runs aren't stored as bests anywhere.
- The mini game player has a hidden game row ('mini-maker') so its runs have sessions; it is left out of listings and the admin games table.
- Store: the platform share in each revenue contract, the store terms, any price rules and a real payment and payout provider are owner decisions; until then the store stays off and only test payments and test payouts work. Taxes (GST, invoices) are not handled.
- Store: asset packs are checked with the same pattern-based file checks as game builds, not an antivirus engine.
- Build certification runs one build at a time on a fixed local port (CERT_PORT, default 4199).
- Rate limiting is in-memory (single instance); needs shared store before horizontal scale.
- Prism Breaker and Reflex Lab use plausibility checks, not full replay; scores labelled accordingly.
- Requirements % is count-based, not effort-weighted.
- Live room updates (SSE hub) live in one API process; a second instance needs a shared pub/sub first.
- Shared clips (MP4/WebM) keep their container metadata; pictures are stripped. Every clip is checked by a moderator before it is public. Shared files are stored on the API's local disk (`MEDIA_DIR`) until object storage is approved.
- Rate limits are keyed per IP address, so players behind one shared address share a limit.
- Shared playlists are unlisted (link only) and cannot be reported yet; titles are screened. Public listing waits for playlist reporting.
- Game of the Day rotation is by slug order, so it is predictable; staff can pin a different game for any day.
- Performance Lab load times come from the anonymous load reports and only show after 20 loads in 7 days; on localhost almost every game shows "Not enough data".
- Daily trivia answers give no rewards on purpose (the answer is public once anyone has answered).
- Several Phase 4 innovation ideas are documented as experiments only (INN-005, 006, 007, 011, 012, 015, 016, 017); INN-015 and INN-017 also need owner approval (sponsorship terms, retro licences).
- White-label sites share accounts, friends and leaderboards with the main site (ADR-017); a site only narrows the game list and changes the look. Separate per-site accounts are not built.
- Site brand colours are checked for contrast against white only; dark-theme contrast for site colours is not checked.
- White-label sites reach the API through a same-origin rewrite on the web server; a site on a host the web server doesn't serve will not work.
- Phone sign-in and carrier billing use test adapters only (codes go to the admin "Test text messages" list). A real SMS provider and real carrier billing need owner approval, contracts and cost.
- Partner sign-in uses a shared secret per site (HS256). Public-key (asymmetric) assertions and secret rotation with overlap are not built; a new secret replaces the old one at once.
- The educator programme needs a privacy and legal review (children's data, school agreements) before it is switched on. Reports show nickname, play count and best score only.
- School sites close social and shopping areas by path, in the API and the web app. A future feature in a new area must be added to the closed list (apps/api/src/services/tenants.ts SCHOOL_CLOSED and apps/web/proxy.ts). School sites need a policy review (children's data, school agreements) before one goes live.
- Meilisearch is optional and not hosted anywhere: running it in production is a cost the owner must approve. The index is rebuilt every 10 minutes, so a newly published game reaches the engine's results within 10 minutes (hidden games are filtered out at once).
- Publishing bridge builds run practice mode only: ranked play, daily challenges, live rooms and cloud saves need Joyloop. Adapters for specific other portals are not built; using another portal's SDK means accepting its terms, which needs the owner.
- Picture-in-picture shows the play area in a floating video window; you control the game in the page. Switching browser tabs may freeze the floating window until you come back (the run is kept). Firefox has no picture-in-picture for pages, so the button is not shown there.
