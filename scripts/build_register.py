"""One-time bootstrap of the master requirements register (docs/requirements/REQUIREMENTS.csv).
After bootstrap the CSV is the source of truth and is edited directly; scripts/req-stats.mjs reports progress.
Row format: (id, module, requirement, charter_ref, source, priority, phase, planning, impl, acceptance, tests, paths, deps)
"""
import csv, sys

T, I, P, D, B = 'Tested', 'Implemented', 'Planned', 'Deferred', 'Blocked'
FS, RR, RTV, RCA, RLR, EX = 'Fully Specified', 'Requires Further Research', 'Requires Technical Validation', 'Requires Commercial Approval', 'Requires Legal Review', 'Intentionally Excluded with Justification'
rows = []
def r(id, module, req, ref, prio, phase, impl=P, acc='', tests='', paths='', deps='', planning=FS, source='charter'):
    rows.append(dict(id=id, module=module, requirement=req, charter_ref=ref, source=source, priority=prio, phase=phase,
                     planning_status=planning, implementation_status=impl, acceptance_criteria=acc, test_ids=tests, implementation_paths=paths, dependencies=deps))

API='apps/api/test/api.test.ts'; E2E='tests/e2e/portal.spec.ts'; MOB='tests/e2e/mobile.spec.ts'; CORE='packages/games-core/test/core.test.ts'; SDKT='packages/sdk/test/protocol.test.ts'

# ---- Foundation / platform (Phase 1) ----
M='Foundation'
r('FND-001',M,'Monorepo with apps/, packages/, games/, docs/, scripts/, tests/','§29','P0',1,T,'pnpm workspace builds and tests from root','CI:build','package.json; pnpm-workspace.yaml')
r('FND-002',M,'Modular-monolith REST API with versioned /api/v1 routes','§28 §31','P0',1,T,'All documented paths routed; unknown routes 404 JSON',f'{API}#contract smoke','apps/api/src/app.ts')
r('FND-003',M,'OpenAPI 3.1 description served at /api/v1/openapi.json','§31','P0',1,T,'Every OpenAPI path responds (contract test)',f'{API}#every OpenAPI path is routed','apps/api/src/openapi.ts')
r('FND-004',M,'Central validation (Zod) with structured error envelope and correlation IDs','§31','P0',1,T,'Invalid input returns 400 with field paths; x-request-id echoed',f'{API}#structured validation errors; security headers','apps/api/src/http.ts')
r('FND-005',M,'SQL migrations with transactional runner and migration table','§30','P0',1,T,'Fresh DB migrates in tests; failed migration rolls back',f'{API}#setup','apps/api/src/migrate.ts')
r('FND-006',M,'Idempotent seed of taxonomy, original games, achievements, config (no fabricated activity)','§30','P0',1,T,'Seed re-runnable; play counts start at zero',f'{API}#lists the five originals','apps/api/src/seed.ts')
r('FND-007',M,'Health endpoint with DB status','§39','P0',1,T,'GET /health returns db ok / 503 degraded',f'{API}#health','apps/api/src/app.ts')
r('FND-008',M,'Next.js web portal with SSR/SSG public pages','§28 §32','P0',1,T,'next build succeeds; public pages server-rendered',f'{E2E}','apps/web')
r('FND-009',M,'Shared game SDK package (protocol, client, host)','§22 §10','P0',1,T,'Protocol unit tests pass',SDKT,'packages/sdk')
r('FND-010',M,'Shared deterministic game logic package used by games and server verifiers','§12 §17','P0',1,T,'Core unit tests pass',CORE,'packages/games-core')
r('FND-011',M,'CI pipeline: install, typecheck, unit/API tests, builds, E2E','§39','P0',1,I,'GitHub Actions workflow green on main','CI','.github/workflows/ci.yml','GitHub Actions minutes')
r('FND-012',M,'Docker Compose local environment (Postgres, API, web)','§39','P0',1,I,'docker compose up serves the stack','manual','infrastructure/docker')
r('FND-013',M,'Environment template without secrets (.env.example)','§29','P0',1,T,'No secrets committed','review','.env.example')
r('FND-014',M,'Database choice: PostgreSQL instead of preferred MongoDB (ADR-002)','§28','P0',1,T,'ADR recorded; ACID ledger/leaderboards tested',f'{API}#concurrent duplicate submissions','docs/DECISIONS.md')
r('FND-015',M,'Redis-backed rate limiting/cache/queues for multi-instance','§28','P1',2,P,'Rate limits shared across instances; BullMQ jobs for sync','','','Redis hosting')
r('FND-016',M,'Separate admin app (apps/admin) instead of /admin route in portal','§26','P1',2,P,'Admin served from separate origin with MFA','', '', 'FND-002',RTV)
r('FND-017',M,'Developer portal app and publisher portal app scaffolds','§29','P2',6,P,'Apps exist with auth','')
r('FND-018',M,'Observability: structured logs, OpenTelemetry traces, Sentry errors','§28 §39','P1',2,P,'Errors captured with request IDs; traces exported','', '', 'Hosting/vendor approval',RCA)
r('FND-019',M,'Persistent project docs (README, AGENTS, state, decisions, register, etc.)','§29','P0',0,I,'All §29 docs exist and are updated each milestone','review','docs/')

# ---- Research / business (Phase 0) ----
M='Research & Business'
r('RES-001',M,'Audit 20 mandatory benchmark platforms with evidence statuses','§3','P0',0,I,'Evidence file lists each site with URL, date, access, confidence','review','docs/research/COMPETITOR_EVIDENCE.md')
r('RES-002',M,'Expand to 60 platforms across 6 segments, deduplicated','§3','P0',0,I,'PLATFORM_LIST.csv has 60 active entries by segment','review','docs/research/PLATFORM_LIST.csv')
r('RES-003',M,'Feature matrix: atomic features × platforms with allowed statuses','§3','P0',0,I,'86 features × 20 benchmarks; Not available only with evidence','review','docs/research/FEATURE_MATRIX.csv')
r('RES-004',M,'Competitor report, SWOT, opportunities, UI/UX benchmarks, gap analysis','§3','P0',0,I,'COMPETITOR_ANALYSIS.md sections present','review','docs/research/COMPETITOR_ANALYSIS.md')
r('RES-005',M,'Deeper game-page and registered-flow audit for remaining 18 benchmarks (only 2 game pages fetched)','§3','P1',0,P,'Each benchmark has ≥1 game page and account-flow observation','', '', 'Browser access',RR)
r('RES-006',M,'Recheck Armor Games, Newgrounds, MSN Games (blocked in first pass)','§3','P1',0,P,'Access result updated with evidence','', '', '',RR)
r('RES-007',M,'Periodic competitor re-audit (quarterly)','§3','P2',0,P,'Dated re-audit entries','', '', '',FS)
r('RES-008',M,'Import prior competitor workbook and map original 84 requirements / 4 deferred rows','§43 §45','P0',0,B,'Each workbook row mapped to a register ID','', '', 'Owner to upload the workbook',RR)
r('BUS-001',M,'Brand name options with trademark/domain checks','§5','P0',0,I,'Shortlist with check results; owner picks','review','docs/BUSINESS_MODEL.md','Paid trademark search needs approval',RLR)
r('BUS-002',M,'Positioning, personas, target countries, segments','§5','P0',0,I,'Documented in BUSINESS_MODEL.md','review','docs/BUSINESS_MODEL.md')
r('BUS-003',M,'Financial model conservative/base/optimistic with documented assumptions','§36','P0',0,I,'Model formulas and assumptions; no forecasts as facts','review','docs/FINANCIAL_MODEL.md')
r('BUS-004',M,'Product line roadmaps (portal, studio, dev platform, distribution, marketplace, white-label, ads, testing, mobile)','§5','P1',0,I,'Each line has buyer/problem/value/cost/metric','review','docs/ROADMAP.md')
r('BUS-005',M,'30/90-day, 6-month, 12-month roadmap','§5 §41','P0',0,I,'Roadmap documented','review','docs/ROADMAP.md')
r('BUS-006',M,'Demand validation experiments plan','§5','P1',3,P,'Experiments with hypotheses and metrics','', '', 'Analytics (ANA-*)')
r('BUS-007',M,'Innovation register with feasibility ranking (§20 ideas)','§20','P0',0,I,'Each idea scored with overlap notes','review','docs/INNOVATION_REGISTER.md')
r('BUS-008',M,'PRD with sitemap, journeys and screen inventory','§6 §44','P0',0,I,'PRD.md with screen IDs and routes','review','docs/PRD.md')
r('BUS-009',M,'Risk register with probability/impact/mitigation/owner','§39','P0',0,I,'RISK_REGISTER.md populated','review','docs/RISK_REGISTER.md')

# ---- Discovery (§7) ----
M='Homepage & Discovery'
r('DIS-001',M,'Original brand identity and logo (working name)','§7 §27','P0',2,I,'Original mark and tokens; no competitor assets','review','apps/web/app/globals.css; public/icon.svg','BUS-001')
r('DIS-002',M,'Responsive header with global search','§7','P0',2,T,'Header search visible on all pages',f'{E2E}#autocomplete','apps/web/app/layout.tsx')
r('DIS-003',M,'Account menu (sign in / profile)','§7','P0',2,T,'Shows Sign in for guests, name for players',f'{E2E}#register','components/HeaderActions.tsx')
r('DIS-004',M,'Notifications centre in header','§7 §40','P1',3,P,'Unread count and inbox','')
r('DIS-005',M,'Language selector','§7 §33','P1',7,P,'Switch locale; persisted','', '', 'I18N-001')
r('DIS-006',M,'Dark/light/system theme with persisted preference','§7','P0',2,T,'Theme applied before paint; persisted',f'{E2E}#accessibility','components/PrefsMenu.tsx')
r('DIS-007',M,'Desktop sidebar and mobile bottom navigation','§7','P0',2,T,'Sidebar ≥861px; bottom nav ≤860px; no horizontal overflow',MOB,'components/Sidebar.tsx; BottomNav.tsx')
r('DIS-008',M,'Configurable homepage sections stored in DB (order/visibility without deploy)','§7','P0',2,T,'Sections from homepage_sections; empty sections hidden',f'{API}#home sections','routes/games.ts')
r('DIS-009',M,'Admin UI to edit homepage sections','§7 §26','P1',2,P,'Reorder/hide sections with audit','', '', 'ADM-*')
r('DIS-010',M,'Hero section','§7','P0',2,T,'Hero with primary CTA to featured game',f'{E2E}#home','app/page.tsx')
r('DIS-011',M,'Promotional banners (admin-managed)','§7','P2',3,P,'Scheduled banners with targeting','')
r('DIS-012',M,'Featured, new, originals, brain, daily rails','§7','P0',2,T,'Rails render with real games',f'{E2E}#home','app/page.tsx')
r('DIS-013',M,'Trending and popular rails based on real play data','§7','P1',2,I,'Popular sorted by real 7-day finished sessions','manual','routes/games.ts')
r('DIS-014',M,'Editor picks and curated playlists','§7','P1',3,P,'Admin-curated collections','')
r('DIS-015',M,'Personal recommendations rail','§7 §15','P1',3,P,'Rule-based recs (REC-*)','', '', 'REC-001')
r('DIS-016',M,'Continue playing / recently played rail','§7','P0',2,T,'Shows after first play',f'{API}#home sections; me/recent','components/ContinuePlaying.tsx')
r('DIS-017',M,'Daily challenge section on home','§7','P0',2,T,'Daily rail present',f'{E2E}#home','')
r('DIS-018',M,'Live events section','§7 §40','P2',4,P,'Shows active events','')
r('DIS-019',M,'Multiplayer/two-player section','§7','P2',4,P,'Shown when multiplayer games exist','', '', 'MP-*')
r('DIS-020',M,'Categories section/links','§7','P0',2,T,'Sidebar + /categories',f'{E2E}#accessibility','')
r('DIS-021',M,'Exclusives section','§7','P2',3,P,'Exclusive-licensed games rail','', '', 'LIC-*')
r('DIS-022',M,'Top rated section (verified ratings only)','§7','P2',3,P,'Ratings from moderated reviews only','', '', 'GD-020')
r('DIS-023',M,'Seasons section','§7 §40','P2',4,P,'')
r('DIS-024',M,'Device-suitable games section (Smart Compatibility)','§7 §20','P1',3,P,'Detects device and filters','')
r('DIS-025',M,'Featured developers section','§7','P3',6,P,'')
r('DIS-026',M,'Hidden gems / rising games sections','§7','P2',3,P,'Data-driven with thresholds','', '', 'ANA-*')
r('DIS-027',M,'Licensed retro collections (GAP-P03)','§7 §43','P3',8,P,'Browse licensed retro collections', '', '', 'LIC-*',RCA,'gap GAP-P03')
r('DIS-028',M,'Daily trivia/facts/reaction tests content (GAP-M06)','§7 §43','P2',4,P,'Scheduled editorial items with review','', '', '',FS,'gap GAP-M06')
r('DIS-029',M,'Creator collections','§7','P3',6,P,'')
r('DIS-030',M,'Game card: title, thumbnail, category, session length, devices, orientation, badges, favourite, quick play','§7','P0',2,T,'Card shows only verified metadata',f'{E2E}#home','components/GameCard.tsx')
r('DIS-031',M,'Game card hover preview/trailer (optional)','§7','P3',3,P,'')
r('DIS-032',M,'Card rating/play count shown only when real (no fakes)','§7','P0',2,T,'No invented counts on home',f'{E2E}#no fake metrics')
r('DIS-033',M,'Auto-expiring new/updated/trending badges (GAP-P05)','§7 §43','P0',2,T,'New expires after 30 days; trending needs ≥100 plays/7d',f'{API}#lists the five originals','routes/games.ts#toCard',source='gap GAP-P05')
r('DIS-034',M,'Admin-configurable badge rules','§43','P1',2,P,'Thresholds in config with audit','', '', '',FS,'gap GAP-P05')
r('DIS-035',M,'Accessibility indicators and download size on cards/pages','§7','P0',2,T,'Measured size from build; accessibility chips',f'{E2E}#game page','app/game/[slug]/page.tsx')
r('DIS-036',M,'Lazy-loaded responsive images, skeletons, error and empty states','§7','P0',2,T,'Lazy images; empty-state copy; API-down notices',f'{E2E}','components/*')
r('DIS-037',M,'A–Z directory with crawlable letter pages (GAP-M01)','§7 §43','P0',2,T,'Stable /a-z/{letter}; disabled empty letters; mobile friendly',f'{E2E}#A–Z; {API}#A–Z','app/a-z',source='gap GAP-M01')
r('DIS-038',M,'Franchise/series pages (GAP-P01)','§7 §43','P2',3,P,'Series page lists sequels/versions','', '', '',FS,'gap GAP-P01')
r('DIS-039',M,'Game wishlist and upcoming releases','§7','P2',4,P,'')
r('DIS-040',M,'Smart Play chips (time + mood + accessibility)','§20','P0',2,T,'Chips link to filtered listings',f'{E2E}#home','app/page.tsx')
r('DIS-041',M,'Surprise me (free random pick)','§20','P1',2,I,'Redirects to random published game','manual','app/surprise/page.tsx',source='competitor')
r('DIS-042',M,'Swipe to Play vertical preview feed (optional)','§20','P3',8,P,'')

# ---- Taxonomy/search (§8) ----
M='Taxonomy & Search'
r('SRC-001',M,'Dynamic category taxonomy (37 categories from charter)','§8','P0',2,T,'All categories seeded with counts',f'{API}#categories','catalogue.ts')
r('SRC-002',M,'Admin management of categories/tags','§8 §26','P1',2,P,'CRUD with audit','')
r('SRC-003',M,'Autocomplete suggestions (games, categories, tags)','§8','P0',2,T,'Suggest returns games/categories',f'{API}#autocomplete; {E2E}#autocomplete','routes/games.ts')
r('SRC-004',M,'Typo tolerance (trigram)','§8','P0',2,T,'glowwrom finds Glowworm',f'{API}#typo tolerant','')
r('SRC-005',M,'Recent searches (device-local) and popular searches','§8','P1',2,I,'Recent stored locally; popular needs analytics','manual','components/SearchBox.tsx','ANA-*')
r('SRC-006',M,'Search by name/category/tag/developer','§8','P0',2,T,'Full-text over title/desc/tags',f'{API}#finds tags','')
r('SRC-007',M,'Filters: mood, duration, device, controls, orientation (GAP-P02), difficulty, accessibility','§8 §43','P0',2,T,'Each filter narrows results',f'{API}#filters','components/GameBrowser.tsx',source='gap GAP-P02')
r('SRC-008',M,'Filters: age, multiplayer','§8','P1',3,P,'')
r('SRC-009',M,'Advanced filters: release date range and capabilities (GAP-P04)','§8 §43','P1',2,I,'releasedAfter/Before and capability params supported by API','manual','routes/games.ts',source='gap GAP-P04')
r('SRC-010',M,'Sorts: relevance, popularity, newest, A–Z; rating sort when ratings exist','§8','P0',2,T,'Sort param honoured',f'{API}#filters','')
r('SRC-011',M,'SEO-friendly category pages; search pages noindex','§8 §32','P0',2,T,'Canonical on category; robots noindex on /search',f'{E2E}#SEO','app/category; app/search')
r('SRC-012',M,'Transparent metadata-based natural-language search','§8','P2',8,P,'Parse "relaxing 5 minute games" into filters','', '', 'AI-001')
r('SRC-013',M,'Dedicated search engine (Meilisearch/Typesense) when catalogue >5k','§28','P3',7,P,'Benchmarked switch','', '', '',RTV)

# ---- Game details (§9) ----
M='Game Details'
r('GD-001',M,'Unique SEO URL /game/{slug}','§9','P0',2,T,'Canonical set',f'{E2E}#SEO')
r('GD-002',M,'Title, description, how-to-play, controls (touch/keyboard)','§9','P0',2,T,'Rendered from API',f'{E2E}#game page')
r('GD-003',M,'Screenshots and trailers','§9','P2',3,P,'Authorized media gallery','')
r('GD-004',M,'Developer, release/update date, categories/tags, age, difficulty, time, orientation, device','§9','P0',2,T,'Info panel',f'{E2E}')
r('GD-005',M,'Language info','§9','P1',7,P,'')
r('GD-006',M,'Favourite button','§9','P0',2,T,'Toggle persists',f'{API}#favourites (merge test)')
r('GD-007',M,'Share (Web Share / copy link)','§9','P0',2,I,'Share after result','manual','components/Player.tsx')
r('GD-008',M,'Fullscreen','§9 §10','P0',2,I,'Fullscreen wrapper; orientation lock attempt','manual','Player.tsx')
r('GD-009',M,'Report a problem form','§9','P0',2,T,'Report stored; admin triage',f'{API}#reports; admin triage','ReportForm.tsx')
r('GD-010',M,'Related/similar games','§9','P0',2,T,'Related by shared categories',f'{API}#game detail')
r('GD-011',M,'Achievements list on game page','§9','P0',2,T,'Achievements listed',f'{API}#game detail')
r('GD-012',M,'Leaderboard on game page','§9','P0',2,T,'Daily/weekly/all tabs',f'{E2E}#Glowworm')
r('GD-013',M,'Personal scores / best on game page','§9','P1',2,I,'Personal best in result panel','manual')
r('GD-014',M,'Guides/tips/video walkthroughs','§9','P2',4,P,'')
r('GD-015',M,'Moderated reviews/comments','§9 §19','P2',4,P,'','', '', 'MOD-*')
r('GD-016',M,'Likes/dislikes and verified ratings','§9','P2',3,P,'One vote per account; abuse limits','')
r('GD-017',M,'Update notes','§9','P2',3,P,'')
r('GD-018',M,'Follow game/developer and release notifications','§9','P2',4,P,'','', '', 'NOT-*')
r('GD-019',M,'Structured data (VideoGame JSON-LD) and Open Graph','§9 §32','P0',2,T,'JSON-LD present',f'{E2E}#SEO')
r('GD-020',M,'AI-assistance disclosure label for games','new','P1',6,P,'Label set at submission','', '', '',FS,'competitor (itch.io)')

# ---- Player (§10) ----
M='Universal Player'
r('PLY-001',M,'Sandboxed iframe player on isolated games origin','§10 §37','P0',2,T,'sandbox attr; cross-origin; parent DOM blocked',f'{E2E}#sandboxed','Player.tsx; gamesServer.ts')
r('PLY-002',M,'Strict postMessage validation: source window, origin, schema, nonce, seq, rate','§10','P0',2,T,'Invalid messages rejected and counted',f'{SDKT}#HostBridge','packages/sdk/src/host.ts')
r('PLY-003',M,'Games-origin CSP: frame-ancestors portal only, connect-src self, no plugins','§10 §37','P0',2,I,'Headers on game HTML','manual','gamesServer.ts')
r('PLY-004',M,'Standard events (14) with versioned schemas','§10','P0',2,T,'All 14 events validate',f'{SDKT}#accepts every valid event type','protocol.ts')
r('PLY-005',M,'Capability negotiation (GAME_READY capabilities); UI shows only declared controls','§10','P0',2,T,'Pause button only when declared',f'{E2E}','Player.tsx')
r('PLY-006',M,'Loading progress, timeout and retry','§10','P0',2,I,'15s timeout → error with retry and fallback','manual','Player.tsx')
r('PLY-007',M,'Restart / play again with new server session','§10','P0',2,T,'HOST_RESTART with new nonce/seed',f'{E2E}#register (play then continue)')
r('PLY-008',M,'Pause/resume (host and tab-switch auto-pause)','§10','P0',2,I,'HOST_PAUSE; visibilitychange pauses','manual','games/src/*')
r('PLY-009',M,'Mute/volume','§10','P0',2,I,'HOST_SETTINGS muted; per-game mute','manual')
r('PLY-010',M,'Keyboard focus, touch, gamepad support','§10','P0',2,T,'Pair Bloom keyboard play',f'{E2E}#Pair Bloom keyboard')
r('PLY-011',M,'Control remapping, left-handed controls, sensitivity','§10','P2',3,P,'')
r('PLY-012',M,'Reduced motion passed to games','§10','P0',2,I,'reducedMotion in HOST_INIT honoured by games','manual')
r('PLY-013',M,'Theatre/distraction-free mode; picture-in-picture where supported','§10','P2',3,P,'')
r('PLY-014',M,'Orientation guidance','§10','P1',2,I,'Portrait games constrained; fullscreen lock attempt','manual')
r('PLY-015',M,'Crash/network recovery and issue reporting','§10','P0',2,I,'Fatal GAME_ERROR → error panel; report form','manual')
r('PLY-016',M,'Exit warning for unsaved progress','§10','P0',2,I,'beforeunload during play','manual')
r('PLY-017',M,'Safe fallback suggestions when a game fails (Smart Game Switch)','§10 §20','P1',2,I,'"Play something else" on error','manual')
r('PLY-018',M,'Deterministic seeded challenges and daily/practice modes','§10','P0',2,T,'Daily seed shared; practice separate',f'{API}#daily')
r('PLY-019',M,'Hints/reveal/mistake highlighting with configurable penalties; assisted scores marked (GAP-M02)','§10 §43','P0',2,T,'Peek hint → assisted; unranked',f'{API}#hints mark assisted; {E2E}#Pair Bloom',source='gap GAP-M02')
r('PLY-020',M,'Configurable hint penalties per game in admin','§43','P1',3,P,'','', '', '',FS,'gap GAP-M02')
r('PLY-021',M,'Game variants with separate scores (GAP-P08)','§10 §43','P1',3,P,'Variant id on session; boards per variant','', '', '',FS,'gap GAP-P08')
r('PLY-022',M,'Practice mode separated from ranked (GAP-P09)','§10 §43','P0',2,T,'Practice never ranks',f'{API}#daily; {E2E}#Sprint Sums',source='gap GAP-P09')
r('PLY-023',M,'SDK inspector in sandbox (GAP-M10 foundation)','§22 §43','P0',2,I,'?inspector shows event timeline and rejections','manual','Player.tsx',source='gap GAP-M10')
r('PLY-024',M,'Cloud saves API with versioning and conflict detection','§10','P0',2,T,'409 on stale version',f'{API}#cloud saves','routes/me.ts')
r('PLY-025',M,'Bridge GAME_SAVE events to cloud saves in the player','§10','P1',3,P,'Save on GAME_SAVE; load into HOST_INIT','', '', 'PLY-024')
r('PLY-026',M,'Save slots, save export','§10','P2',3,P,'')
r('PLY-027',M,'Shared-device profiles','§10 §14','P2',4,P,'')
r('PLY-028',M,'Deep links to eligible levels; QR device handoff','§10','P2',4,P,'')
r('PLY-029',M,'Low-memory handling; browser back protection','§10','P2',3,P,'',planning=RTV)
r('PLY-030',M,'Measured download-size indicator','§10','P0',2,T,'size_kb measured from built files',f'{E2E}#game page','seed.ts')
r('PLY-031',M,'Adaptive tutorials / adaptive difficulty (consent)','§10 §20','P3',8,P,'')

# ---- Providers (§11) ----
M='Provider Integration'
r('PRV-001',M,'Provider adapter interface (catalogue, details, launch URL, thumbnails, tags, devices)','§11','P1',2,P,'Adapter contract + labelled dev adapter','', '', 'Provider agreement',RCA)
r('PRV-002',M,'Research GameDistribution, GamePix, GameMonetize, Famobi, Gamezop, GameSnacks, Playgama, Playtouch, MarketJS terms','§11','P1',0,I,'Distribution segment researched','review','docs/research')
r('PRV-003',M,'Scheduled/manual sync, duplicate fingerprinting, metadata versioning','§11','P1',5,P,'')
r('PRV-004',M,'Health checks, broken URL/image detection, automatic quarantine','§11','P1',5,P,'quarantined status exists in schema','', 'apps/api/src/migrations/001_init.sql')
r('PRV-005',M,'Licence expiry, territory and rights tracking per title','§11 §13','P1',5,P,'')
r('PRV-006',M,'Provider analytics and catalogue quality reports','§11','P2',5,P,'')
r('PRV-007',M,'Provider-controlled ads distinguished','§11 §21','P1',5,P,'')
r('PRV-008',M,'Feature flag provider-catalogue off until authorized','§11','P0',2,T,'Flag false by default',f'{API}#feature flags')

# ---- Studio (§12) ----
M='Original Game Studio'
r('STU-001',M,'3–5 polished original playable games','§12','P0',2,T,'5 originals playable in browser',f'{E2E}','games/src')
r('STU-002',M,'Glowworm (grid crawler, replay-verified)','§12','P0',2,T,'Play → verified score',f'{E2E}#Glowworm; {CORE}')
r('STU-003',M,'Pair Bloom (memory, accessible DOM, hints)','§12','P0',2,T,'Keyboard play; hints assisted',f'{E2E}#Pair Bloom; {CORE}')
r('STU-004',M,'Sprint Sums (quick maths, replay-verified)','§12','P0',2,T,'Answers verified',f'{E2E}#Sprint Sums; {CORE}')
r('STU-005',M,'Reflex Lab (reaction, plausibility-checked)','§12','P0',2,T,'False starts rejected',f'{API}#Reflex Lab; {CORE}')
r('STU-006',M,'Prism Breaker (brick breaker, levels, plausibility-checked)','§12','P0',2,T,'Score bound per level',f'{API}#Prism Breaker; {CORE}')
r('STU-007',M,'Further planned originals: Tic-Tac-Toe, Sudoku, Minesweeper, Word Puzzle, Number Merge, Bubble Pop, Endless Runner, Car Dodge, Connect Four, chess/strategy','§12','P1',3,P,'Each with tests and verifier','')
r('STU-008',M,'Original assets with provenance recorded','§12 §13','P0',2,T,'Licence row per game',f'{API}#setup','LICENSE_REGISTER.md')
r('STU-009',M,'Automated gameplay tests per game','§12','P0',2,T,'Core sims + E2E',f'{CORE}; {E2E}')
r('STU-010',M,'Deterministic replay where relevant','§12','P0',2,T,'Replay reproduces score',f'{CORE}#replay reproduces')
r('STU-011',M,'Level tools / level editor; moderated user maps','§12','P3',6,P,'')
r('STU-012',M,'Game design documents and IP roadmap','§12','P1',3,P,'')
r('STU-013',M,'Templates & Instant Mini Game Creator (no arbitrary code in trusted origin)','§12 §20','P3',6,P,'')

# ---- Rights (§13) ----
M='Content & Rights'
r('LIC-001',M,'Licence register (ownership, source, commercial use, redistribution, modification, ads, offline, territory, exclusivity, expiry, provenance)','§13','P0',2,T,'licences table linked to games',f'{API}#setup','001_init.sql')
r('LIC-002',M,'Automatic rights enforcement (territory/expiry gating)','§13','P1',5,P,'')
r('LIC-003',M,'Hotlinking prevention (frame-ancestors)','§13','P0',2,I,'Games framable only by portal','manual','gamesServer.ts')
r('LIC-004',M,'Game removal/takedown procedure','§13','P0',2,T,'Admin hide removes from catalogue (audited)',f'{API}#hiding a game')

# ---- Users (§14) ----
M='Users & Profiles'
r('USR-001',M,'Guest play without registration (persisted guest)','§14','P0',2,T,'Guest created on first play',f'{API}; {E2E}#Glowworm')
r('USR-002',M,'Email registration and login','§14','P0',2,T,'Register/login flows',f'{API}#accounts; {E2E}#register')
r('USR-003',M,'Password hashing (scrypt) and timing-safe verify','§14 §37','P0',2,T,'Same error for wrong password/unknown email',f'{API}#same error')
r('USR-004',M,'Session management: list sessions, logout, logout all','§14','P0',2,T,'Revocation immediate',f'{API}#cookie sessions')
r('USR-005',M,'Guest→account in-place upgrade keeps progress','§14','P0',2,T,'XP/achievements retained',f'{API}#registering as a guest')
r('USR-006',M,'Safe guest merge on login without overwrite; explicit guest reset (GAP-P06)','§14 §43','P0',2,T,'Merge union; reset wipes',f'{API}#merges; guests can reset',source='gap GAP-P06')
r('USR-007',M,'Account deletion and data export','§14 §37','P0',2,T,'Password-confirmed delete anonymises; export JSON',f'{API}#export')
r('USR-008',M,'Unique username, display name; reserved names (impersonation)','§14','P0',2,T,'Reserved usernames rejected',f'{API}#reserved')
r('USR-009',M,'Account enumeration resistance','§14','P0',2,T,'Generic conflict/login errors',f'{API}#non-specific')
r('USR-010',M,'Password recovery via email','§14','P0',3,P,'Signed single-use reset links','', '', 'Email provider',RCA)
r('USR-011',M,'Mobile OTP login','§14','P2',7,P,'', '', '', 'SMS provider',RCA)
r('USR-012',M,'Google/Apple sign-in','§14','P1',3,P,'', '', '', 'OAuth app registration')
r('USR-013',M,'Optional MFA (TOTP)','§14','P1',3,P,'')
r('USR-014',M,'Avatar, country/language, privacy settings','§14','P1',3,P,'')
r('USR-015',M,'Level/XP display, achievements, statistics, history on profile','§14','P0',2,T,'Profile shows level/XP/achievements',f'{E2E}#register')
r('USR-016',M,'Cosmetic profile customization, avatar items, inventory','§14 §16','P2',4,P,'')
r('USR-017',M,'Age-appropriate onboarding and age gate','§14 §27','P0',3,P,'Year-of-birth prompt before accounts; under-13 flows','', '', '',RLR,'competitor (Agame, Kongregate)')
r('USR-018',M,'Minimal data collection and privacy defaults','§14','P0',2,T,'Guests store no PII',f'{API}#export')

# ---- Recs (§15) ----
M='Recommendations'
r('REC-001',M,'Rule-based recommendations (because-you-played, similar, device-suitable)','§15','P1',3,P,'')
r('REC-002',M,'User reset/opt-out of personalization','§15','P1',3,P,'')
r('REC-003',M,'ML recommendations when lawful data suffices','§15','P3',8,P,'',planning=RTV)
r('REC-004',M,'No sensitive inference / no behavioural ads to children','§15','P0',2,T,'No ads/tracking present (flag off)',f'{API}#feature flags')

# ---- Gamification (§16) ----
M='Gamification & Rewards'
r('GAM-001',M,'XP and levels','§16','P0',2,T,'XP from ledger; level curve',f'{API}#rewarded once')
r('GAM-002',M,'Auditable idempotent reward ledger with atomic updates','§16','P0',2,T,'Concurrent submissions reward once; xp == ledger sum',f'{API}#concurrent duplicate')
r('GAM-003',M,'Daily reward cap / abuse prevention','§16','P0',2,I,'50 rewarded sessions/day','manual','services/rewards.ts')
r('GAM-004',M,'Platform and game-specific achievements, server-derived','§16','P0',2,T,'Achievements from server facts only',f'{API}#streak; Perfect Garden')
r('GAM-005',M,'Daily login rewards and optional non-punitive streaks','§16','P2',3,P,'')
r('GAM-006',M,'Daily/weekly quests and milestones','§16 §18','P1',3,P,'')
r('GAM-007',M,'Daily Game Passport stamps','§20','P1',3,T,'Passport stamps on /daily',f'{E2E}#daily','app/daily/DailyHub.tsx')
r('GAM-008',M,'Featured daily achievement with idempotent bonus (GAP-P11)','§16 §43','P2',3,P,'','', '', '',FS,'gap GAP-P11')
r('GAM-009',M,'Virtual coins (non-cash), cosmetic unlocks, inventory distinguishing earned vs purchased','§16','P2',5,P,'',planning=RLR)
r('GAM-010',M,'Referral rewards','§16','P2',3,P,'')
r('GAM-011',M,'Seasonal progression and free season rewards','§16','P2',4,P,'')
r('GAM-012',M,'Gifting (after fraud/privacy/commercial review)','§16','P4',5,P,'',planning=RCA)
r('GAM-013',M,'Admin reward rules and ledger view','§16 §26','P1',3,P,'')

# ---- Scores (§17) ----
M='Scores & Leaderboards'
r('SCR-001',M,'Server-issued sessions and seeds; browser scores untrusted','§17 §37','P0',2,T,'Score requires valid session',f'{API}#someone else')
r('SCR-002',M,'Replay verification for deterministic games','§17','P0',2,T,'Tampered score rejected',f'{API}#tampered')
r('SCR-003',M,'Plausibility checks (min duration, max score, timing)','§17','P0',2,T,'Too-fast runs rejected',f'{API}#faster than the game allows')
r('SCR-004',M,'Neutral rejection messaging; no public accusations','§17','P0',2,T,'No "cheat" wording',f'{API}#neutrally')
r('SCR-005',M,'Game leaderboards daily/weekly/all-time; best per player; tie-break earliest','§17','P0',2,T,'Board shows me rank',f'{API}#verified; {E2E}#Glowworm')
r('SCR-006',M,'Exclude practice and assisted runs from ranking','§17','P0',2,T,'',f'{API}#hints')
r('SCR-007',M,'Monthly, seasonal, country, regional, friends, team boards','§17','P2',4,P,'')
r('SCR-008',M,'Cross-game normalized rankings with versioned rules (GAP-P10)','§17 §43','P2',4,P,'','', '', '',FS,'gap GAP-P10')
r('SCR-009',M,'Leaderboard snapshots, resets, review and appeals','§17','P1',3,P,'')
r('SCR-010',M,'Game-version tracking on sessions','§17','P1',3,P,'')
r('SCR-011',M,'Fair Play Passport public explanation','§20','P0',2,T,'Rules shown on leaderboards',f'{E2E}')

# ---- Tournaments (§18) ----
M='Tournaments & Challenges'
r('TRN-001',M,'Daily deterministic challenges, one ranked attempt per day','§18','P0',2,T,'Second attempt practice',f'{API}#daily')
r('TRN-002',M,'Daily puzzle archive with historical replay as practice (GAP-M03)','§18 §43','P1',2,T,'Archived seeds replay as practice',f'{API}#archived dailies',source='gap GAP-M03')
r('TRN-003',M,'Weekly/monthly/seasonal challenges','§18','P1',3,P,'')
r('TRN-004',M,'Tournaments: registration, schedules, brackets, standings, disputes, non-cash rewards','§18','P2',4,P,'')
r('TRN-005',M,'Challenge Link / Beat My Game','§20','P1',3,P,'Signed link with seed and target score','', '', 'SCR-*')
r('TRN-006',M,'Collaborative community goals','§18','P2',4,P,'')
r('TRN-007',M,'Brand-sponsored events (approval-gated)','§18','P3',5,P,'',planning=RCA)
r('TRN-008',M,'No entry fees, wagering or cash prizes','§2 §18','P0',2,T,'No payment paths exist',f'{API}#feature flags',planning=FS)

# ---- Social (§19) ----
M='Multiplayer & Community'
for i,(t,p,ph) in enumerate([('Friends and requests','P2',4),('Online two-player rooms with codes/links','P2',4),('Quick match','P3',4),('Presence privacy','P2',4),('Asynchronous challenges','P2',4),('Teams/clans and roles','P3',4),('Clubs','P3',4),('Spectator mode','P3',4),('Reconnect and latency indicators','P2',4),('Phone-as-controller QR pairing','P3',8),('Ghost replays','P2',4),('Activity feed','P3',4),('Forums with threads, replies, search, report, block (GAP-P12)','P2',4),('Polls and community feature voting','P2',4),('Contributor recognition badges (GAP-P13)','P2',4),('In-game image sharing with consent/moderation (GAP-P14)','P2',4),('Gameplay video upload with attribution/moderation (GAP-P07)','P3',4),('Community game approval voting by trusted reviewers (GAP-M04)','P2',6),('Reputation-weighted voting with anti-manipulation (GAP-M05)','P2',6),('Hosted live events with host controls (GAP-P29)','P2',4),('Reporting, blocking, appeals, child-safe defaults','P1',4),('No unrestricted stranger messaging for children','P0',4)]):
    gap = 'gap ' + t[t.find('GAP-'):t.find(')',t.find('GAP-'))] if 'GAP-' in t else 'charter'
    r(f'SOC-{i+1:03d}',M,t,'§19' + (' §43' if 'GAP' in t else ''),p,ph,P,'',source=gap)

# ---- Monetization (§21) ----
M='Ads, Subscriptions & Commerce'
for i,(t,p,pl) in enumerate([('Ad framework: banner/native/interstitial/rewarded with consent and frequency caps','P1',RCA),('Age-appropriate ads; no rewards for clicks','P0',RLR),('Premium plan with enforceable benefits','P2',RCA),('Payment verification, renewals, cancellation, receipts, refunds','P2',RCA),('In-game item catalogue and purchases (GAP-P18)','P3',RCA),('Consumables with ledger and no duplicate consumption (GAP-P19)','P3',RCA),('Invalid traffic monitoring and ad reconciliation','P2',FS),('Monetization behind feature flags, off by default','P0',FS),('Subscriber-exclusive games tier','P3',RCA)]):
    impl = T if 'feature flags' in t else P
    r(f'MON-{i+1:03d}',M,t,'§21' + (' §43' if 'GAP' in t else ''),p,5,impl,'Flag ads/subscriptions false' if impl==T else '',f'{API}#feature flags' if impl==T else '',planning=pl)

# ---- Developer (§22–23) ----
M='Developer Portal & SDK'
for i,(t,p,ph) in enumerate([('Developer registration, profiles, custom URLs with impersonation safeguards (GAP-P15)','P2',6),('Studios with team roles and ownership transfer (GAP-P23)','P2',6),('Build upload, validation, malware scan, resource limits, human approval','P2',6),('Versions, preview, rollback','P2',6),('Approval/rejection with actionable feedback and appeals','P2',6),('Developer analytics and revenue reports; analytics API','P2',6),('Scoped game identity tokens with server verification (GAP-P27)','P2',6),('Full SDK inspector with ad/score simulations (GAP-M10)','P3',6),('Developer data service: per-game scoped storage with quotas (GAP-M11)','P3',6),('Networking SDK: rooms, matchmaking, reconnect (GAP-P24)','P3',6),('Private expiring revocable access keys (GAP-M09)','P2',6),('Devlogs with moderation and subscriptions (GAP-P25)','P3',6),('Certification test suite before submission','P1',6),('Academy, tutorials, examples for JS, Phaser, Construct, Unity WebGL','P2',6),('Game jams and competitions','P3',6),('Publishing lifecycle: rights review → automated checks → QA → playtest → staged launch → release → monitoring (staged launch from competitor research)','P1',6),('Public quality score distinct from internal QA (GAP-P28)','P2',6),('Audience testing cohorts and thresholds (GAP-P22)','P2',6),('Thumbnail A/B testing','P3',6)]):
    gap = 'gap ' + t[t.find('GAP-'):t.find(')',t.find('GAP-'))] if 'GAP-' in t else 'charter'
    r(f'DEV-{i+1:03d}',M,t,'§22 §23' + (' §43' if 'GAP' in t else ''),p,ph,P,'',source=gap)
r('DEV-020',M,'Game SDK protocol v1 with client SDK used by originals','§22','P0',2,T,'Originals use SDK; protocol tests',f'{SDKT}; {E2E}','packages/sdk')

# ---- Marketplace / publisher (§24–25) ----
M='Marketplace & Distribution'
for i,(t,p,pl) in enumerate([('Game and asset storefronts','P3',RCA),('Creator storefronts with themes (GAP-P21)','P3',RCA),('Pay-what-you-want with minimum (GAP-M07)','P3',RCA),('Multi-creator bundles with revenue allocation (GAP-M08)','P3',RCA),('Versioned revenue-share contracts, payouts and settlement (GAP-P20)','P3',RCA),('Publisher registration, scoped API keys, domain allowlists','P3',FS),('Embeddable games/collections (Instant Game Widget)','P3',FS),('Public metadata/capabilities API with limits','P3',FS),('Partner analytics, webhooks, sandbox, docs','P3',FS),('QR instant launch, kiosk and smart TV modes','P4',RTV)]):
    gap = 'gap ' + t[t.find('GAP-'):t.find(')',t.find('GAP-'))] if 'GAP-' in t else 'charter'
    r(f'MKT-{i+1:03d}',M,t,'§24 §25' + (' §43' if 'GAP' in t else ''),p,6 if i<5 else 7,P,'',planning=pl,source=gap)

# ---- Admin (§26) ----
M='Admin & CMS'
r('ADM-001',M,'RBAC roles (player/editor/admin) on admin API','§26','P0',2,T,'Players 403, guests 401',f'{API}#players and guests cannot')
r('ADM-002',M,'Audit log of all admin writes with reason','§26','P0',2,T,'Audit row with actor/before/after',f'{API}#audited')
r('ADM-003',M,'Executive overview with real counts','§26','P0',2,T,'Overview numbers from DB',f'{API}#hiding a game; {E2E}#admin')
r('ADM-004',M,'Games status/featured management','§26','P0',2,T,'Hide/publish/feature',f'{API}#hiding a game')
r('ADM-005',M,'Reports triage','§26','P0',2,T,'Resolve/dismiss',f'{API}#report triage')
r('ADM-006',M,'Feature flags and kill switches','§26','P0',2,T,'Admin-only toggle; public read',f'{API}#feature flags')
r('ADM-007',M,'Admin MFA','§26','P0',3,P,'TOTP required for staff','', '', 'USR-013')
r('ADM-008',M,'Users, categories, homepage, banners, collections, leaderboards, tournaments, achievements, rewards, developers, publishers, licensing, subscriptions, ads, notifications, moderation, support, CMS/SEO, languages/tenants, A-B tests, analytics, staff, health, events calendar, reconciliation, contracts, privacy requests modules','§26','P1',3,P,'Each module API-backed with audit')
r('ADM-009',M,'Bulk operations, CSV/Excel exports, soft deletion, config history and rollback','§26','P1',3,P,'')

# ---- UX / a11y / family (§27) ----
M='UX, Accessibility & Family'
r('UX-001',M,'Design system tokens (colour, type, spacing, radius), light/dark','§27','P0',2,T,'Tokens in CSS; dark theme',f'{E2E}#accessibility','globals.css; docs/DESIGN_SYSTEM.md')
r('UX-002',M,'WCAG 2.2 AA automated checks on key pages (axe)','§27','P0',2,T,'No serious/critical axe violations on 13 pages',f'{E2E}#accessibility')
r('UX-003',M,'Manual WCAG audit incl. screen readers','§27','P0',3,P,'Audit report','', '', 'Specialist time',RCA)
r('UX-004',M,'Saved accessibility preferences: reduced motion, large text, mute','§27','P0',2,I,'Prefs persisted and applied','manual','PrefsMenu.tsx')
r('UX-005',M,'Skip link, focus styles, keyboard navigation','§27','P0',2,T,'Keyboard play and focus',f'{E2E}#Pair Bloom')
r('UX-006',M,'Accessibility Game Finder filters','§20','P0',2,T,'Accessibility filter',f'{API}#filters')
r('UX-007',M,'Lite Gaming Mode','§20','P1',2,I,'Lite toggle reduces effects; data-saving measurement pending','manual','PrefsMenu.tsx')
r('UX-008',M,'Family profiles, time settings, private family rooms (Family Game Hub)','§27','P2',4,P,'')
r('UX-009',M,'Parent resource hub (GAP-P17)','§27 §43','P1',2,I,'/parents page; specialist review pending','manual','lib/pages.ts',source='gap GAP-P17')
r('UX-010',M,'Educator programme: teacher accounts, classroom collections, reporting (GAP-M12)','§27 §43','P2',7,P,'',planning=RLR,source='gap GAP-M12')
r('UX-011',M,'High-fidelity designs for all screen inventory flows','§27','P1',2,P,'Design file covering screen inventory','')
r('UX-012',M,'Published content-safety policy','new','P0',2,I,'Guidelines/parents pages (draft)','manual','lib/pages.ts',source='competitor (Coolmath)')

# ---- Tech / DB / API / security / perf (§28–§39) ----
M='Security & Compliance'
r('SEC-001',M,'Threat model documented','§37','P0',2,I,'THREAT_MODEL section in SECURITY.md','review','docs/SECURITY.md')
r('SEC-002',M,'Secure headers on API, portal and games origin','§37','P0',2,T,'nosniff, frame DENY, CSP',f'{API}#security headers')
r('SEC-003',M,'CORS allowlist (portal only)','§37','P0',2,T,'Games origin not allowed',f'{API}#CORS')
r('SEC-004',M,'CSRF defence for cookie writes (custom header)','§37','P0',2,T,'403 without header',f'{API}#CSRF')
r('SEC-005',M,'Rate limiting on auth, sessions, saves, reports','§37','P0',2,I,'Limits in place (single instance)','manual')
r('SEC-006',M,'httpOnly SameSite session cookie; revocable sessions','§37','P0',2,T,'',f'{API}#logout-all')
r('SEC-007',M,'Games cannot access portal auth tokens/cookies or privileged APIs','§37','P0',2,T,'Cross-origin frame; httpOnly cookie; CORS',f'{E2E}#sandboxed')
r('SEC-008',M,'Production games origin on separate registrable domain + per-game subdomains','§37','P0',3,P,'DNS/CDN config','', '', 'Domain purchase',RCA)
r('SEC-009',M,'Dependency scanning in CI','§37','P1',2,P,'npm audit / Dependabot','')
r('SEC-010',M,'Secrets management; prod refuses default secret','§37','P0',2,I,'Prod requires TOKEN_SECRET ≥32 chars','manual','config.ts')
r('SEC-011',M,'Nonce-based CSP for portal (remove unsafe-inline)','§37','P1',3,P,'')
r('SEC-012',M,'Legal review: GDPR, DPDP, COPPA, cookies, consumer, advertising','§37','P0',3,P,'Counsel sign-off','', '', 'Counsel',RLR)
r('SEC-013',M,'Consent dashboard / privacy preference centre','§37','P0',3,P,'Before any optional cookies/analytics','', '', '',FS,'competitor (CrazyGames, 247)')
r('SEC-014',M,'Responsible disclosure policy; future bug bounty','§37','P1',3,P,'security.txt and policy')
r('SEC-015',M,'Backups, tested restores, DR plan','§37 §39','P0',3,P,'', '', '', 'Hosting')
r('SEC-016',M,'Independent security review pass','§42','P0',2,I,'SECURITY_REVIEW.md findings tracked','review','docs/SECURITY_REVIEW.md')
M='Performance & PWA'
r('PRF-001',M,'Lightweight original games (<20 KB each)','§38','P0',2,T,'Build reports sizes','build','games/scripts/build.mjs')
r('PRF-002',M,'Core Web Vitals targets (LCP ≤2.5s, INP ≤200ms, CLS ≤0.1) measured','§38','P0',3,P,'Lighthouse CI budget','')
r('PRF-003',M,'Catalogue API p95 <300ms under documented load (k6)','§38','P1',3,P,'k6 report','')
r('PRF-004',M,'PWA manifest and icon','§38','P0',2,I,'manifest.webmanifest served','manual','app/manifest.ts')
r('PRF-005',M,'Service worker offline shell and Offline Game Vault','§38 §20','P1',3,P,'')
r('PRF-006',M,'React Native readiness; WebView tests','§38','P3',8,P,'')
M='SEO & Content'
r('SEO-001',M,'Unique titles/descriptions, canonicals','§32','P0',2,T,'',f'{E2E}#SEO')
r('SEO-002',M,'XML sitemap and robots (private pages disallowed)','§32','P0',2,T,'',f'{E2E}#SEO')
r('SEO-003',M,'Breadcrumbs, Open Graph, structured data','§32','P0',2,T,'',f'{E2E}#SEO')
r('SEO-004',M,'hreflang','§32','P1',7,P,'','', '', 'I18N-001')
r('SEO-005',M,'Original guides/blog/editorial; newsletter with consent (GAP-P16)','§32 §43','P2',3,P,'',source='gap GAP-P16')
r('SEO-006',M,'Press kit (GAP-P26)','§32 §43','P2',3,P,'',source='gap GAP-P26')
r('SEO-007',M,'Public roadmap and feedback workflow','§32','P1',2,I,'/roadmap page','manual','lib/pages.ts')
r('SEO-008',M,'404 page and redirects','§32','P0',2,T,'404 status and page',f'{E2E}#unknown routes')
M='Internationalization & Enterprise'
r('I18N-001',M,'i18n framework; English, Hindi, Gujarati, Arabic (RTL), Spanish, French, Portuguese','§33','P1',7,P,'')
r('I18N-002',M,'Multi-tenant configuration and isolation (white-label)','§33','P3',7,P,'')
r('I18N-003',M,'Carrier billing and partner SSO adapters','§33','P3',7,P,'',planning=RCA)
M='Analytics & Experiments'
r('ANA-001',M,'First-party event taxonomy with consent, dedup, retention','§34','P1',3,P,'')
r('ANA-002',M,'Dashboards: DAU/WAU/MAU, load success, start conversion, retention','§34','P1',3,P,'')
r('ANA-003',M,'Experiment framework with guardrails','§34','P2',3,P,'')
M='Operations'
r('OPS-001',M,'Hosting comparison and owner approval before production','§39','P0',3,P,'Option comparison doc; approval','', '', 'Owner approval',RCA)
r('OPS-002',M,'Staging/prod environments, HTTPS/CDN, alerts, uptime','§39','P0',3,P,'')
r('OPS-003',M,'Incident runbooks and kill switches','§39','P0',2,I,'INCIDENT_RUNBOOK.md; feature flags','review','docs/INCIDENT_RUNBOOK.md')
r('OPS-004',M,'Live-ops event engine and calendar','§40','P2',4,P,'')
r('OPS-005',M,'Support centre, tickets and structured bug reports','§40','P1',3,P,'','', '', 'GD-009')
r('OPS-006',M,'In-app inbox, optional email/push with preferences and quiet hours','§40','P1',3,P,'')
r('OPS-007',M,'Cross-browser matrix (Safari, Firefox, Edge, iOS, Android)','§39','P0',3,P,'Playwright projects for WebKit/Firefox','', '', 'Browser binaries in CI')
r('OPS-008',M,'Marketing and launch plan with channel plans','§35','P1',3,P,'')
r('OPS-009',M,'Mobile responsive E2E (Pixel 7)','§39','P0',2,T,'No overflow; bottom nav',MOB)

# ---- §20 innovation not covered elsewhere ----
M='Innovation'
for i,t in enumerate(['AI Play Concierge (verified catalogue only, abstains when unsure)','Gaming Wrapped / Yearbook (opt-in)','Skill Journey','Game Remix Collections / playlists','Play Party synchronized playlists','Regional Gaming Festivals / Festival Game Worlds','World vs World regional competitions','Universal Game Profile across partners','AI Game Coach (not in ranked)','Game Replay Studio','Custom Gaming Rooms','GameLab / Beta Club playtesting','Game Performance Lab benchmarks','Gaming Clubs','Developer Sponsorship (approval)','Create & Challenge','Game Time Machine (licensed retro)','Game of the Day']):
    r(f'INN-{i+1:03d}',M,t,'§20','P2' if i not in (0,) else 'P2',8 if i in (0,1,2,7,8,9) else 4,P,'Hypothesis + experiment in INNOVATION_REGISTER.md')

# ---- New candidates from research not already covered ----
M='Competitor-derived'
for i,(t,p,ph) in enumerate([('Developer submission cooldowns / resubmission rules','P2',6),('Multi-platform publishing bridge (one SDK → other portals)','P2',7),('Blocked-network/school mirror domain (policy review)','P4',7),('Branded advergame / reskin service for B2B','P3',7),('Community links (Discord) and code of conduct','P2',3),('Sweepstakes/prize promotions (restricted: legal review; avoid gambling-like mechanics)','P4',5)]):
    r(f'CMP-{i+1:03d}',M,t,'§3 research',p,ph,P,'',planning=RLR if 'legal' in t or 'policy' in t else FS,source='competitor research')

# ---- Restricted/excluded tracked ----
M='Restricted'
r('RST-001',M,'Real-money gaming, betting, wagering, cash prizes, withdrawals','§2','—','—',D,'Not built; requires separate lawful business case and approval',planning=EX)
r('RST-002',M,'Casino-style / gambling mechanics, loot boxes, paid randomized rewards','§2','—','—',D,'Not built',planning=EX)
r('RST-003',M,'Adult content','§2','—','—',D,'Not listed',planning=EX)
r('RST-004',M,'Cash-equivalent or transferable virtual currency','§16','—','—',D,'Coins non-transferable, no cash value',planning=EX)

out = sys.argv[1]
with open(out,'w',newline='') as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
    w.writeheader(); w.writerows(rows)
ids=[x['id'] for x in rows]; assert len(ids)==len(set(ids)), 'duplicate ids'
print(len(rows),'requirements written')
