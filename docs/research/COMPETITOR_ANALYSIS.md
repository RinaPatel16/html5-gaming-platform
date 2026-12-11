# Competitor Analysis - HTML5 Browser Gaming Platform

Date: 2026-12-11. Based on COMPETITOR_EVIDENCE.md, FEATURE_MATRIX.csv (86 features x 20 benchmarks) and PLATFORM_LIST.csv (60 platforms). No traffic or revenue figures are given except operators' own claims, labelled "self-reported". Anything not seen is "Not verified".

## 1. Executive summary
- The casual HTML5 portal market is crowded and mature. Leaders (CrazyGames, Poki) compete on catalogue quality, a developer pipeline with QA and staged launches, and an SDK that ties ads, accounts, cloud saves and leaderboards together.
- Player-facing features are thin on most portals: categories, tags, new/popular lists and a game page are universal; accounts, favourites, leaderboards and achievements are present on fewer than half of the 20 benchmarks; XP/levels and tournaments were not verified at any of the 20.
- Monetisation is overwhelmingly ad-based with ~50% developer revenue share where stated (Y8, Lagged, Gamezop B2B). Subscriptions are a minority (Coolmath, Arkadium Plus, Newgrounds Supporter; CrazyGames "Premium Perks" partially seen).
- B2B/white-label distribution is a large adjacent segment (GameDistribution/Azerion, Famobi, GamePix, GameMonetize, MarketJS, Playtouch, Gamezop) - often the same catalogue resold.
- Distribution channels are shifting: Facebook Web Games ended 2026-09-30 (Instant Games remain); YouTube Playables, Discord Activities and Telegram are newer outlets. Playgama Bridge offers one SDK for many portals.
- Realistic differentiators for us: trustworthy originals with a rights register, a transparent progression layer (XP/achievements/quests) across games, family/education safety, and an honest developer portal with playtesting and analytics. Each of these already exists somewhere, so execution and combination, not novelty, must be the USP.

## 2. Per-segment observations
- Big general portals (CrazyGames, Poki, Y8, Kizi, Agame/GamesGames, Lagged, Play123, SilverGames, Gameflare): large catalogues, strong taxonomy, kids sub-sites (CrazyGames, Poki, Agame), localisation (Lagged 20+ languages, SilverGames ~47, Play123 ~30). Developer portals at CrazyGames, Y8, Lagged with SDKs.
- Legacy/community portals (Kongregate, Newgrounds, Armor Games): accounts, badges/medals, ratings, community; some contraction (Kongregate 2020 freeze; Armor Games 2024 layoffs). Access was poor for Armor Games and Newgrounds.
- Curated/brand portals (Coolmath, Arkadium, 247 Games, Addicting Games): daily games, subscriptions, apps, strong safety/brand curation (Coolmath forbids violence and IAP).
- Indie marketplace (itch.io): richest filtering (input, session length, accessibility, AI-assistance), jams, devlogs, bundles, paid games.
- Distribution/B2B: catalogue licensing, feeds/RSS, embeds, white-label portals, telco VAS.
- Engines/tools: GDevelop and Construct target beginners (no-code, browser editors, AI tutor in GDevelop); Defold lists Poki as a target; PixiJS/Babylon/PlayCanvas moving to WebGPU.
- Social/instant: platform-owned audiences with their own SDKs and certification (YouTube Playables, Meta Instant Games, Discord, Telegram).

## 3. SWOT for our planned platform
Strengths (planned): original games with clear rights; no real-money gaming (contrast: SilverGames has Casino/Slots categories); guest play; developer/publisher ecosystem planned from day one.
Weaknesses: no catalogue, audience or brand yet; incumbents already offer SDKs, QA, playtesting and revenue share; ad-funded economics need scale.
Opportunities: cross-game progression (XP and tournaments not verified at the 20 benchmarks); family/education trust (only Coolmath shows a strong safety policy plus accessibility page); developer tooling transparency (staged launch metrics, playtesting); multi-channel distribution (Playables, Discord, Telegram) via a single SDK; accessibility filters (only itch.io observed).
Threats: Poki/CrazyGames scale and developer exclusivity; ad-market volatility; platform policy shifts (Meta Web Games sunset); catalogue commoditisation through B2B feeds; regulatory exposure for kids/privacy.

## 4. Market opportunities
1. Progression layer across games (XP, quests, seasonal events) - mostly absent or game-dependent at benchmarks.
2. Family-safe and classroom-friendly mode with documented review policy (Coolmath model) plus accessibility statement.
3. Developer playtesting + analytics + staged launch as a published, transparent process (Poki, CrazyGames, Y8 show demand).
4. Rich discovery filters (input method, session length, accessibility, orientation) borrowed from itch.io/Friv concepts.
5. B2B white-label and feeds as a second revenue line (Gamezop 50% model, GameDistribution, Famobi).
6. Distribution to new surfaces (YouTube Playables, Discord Activities, Telegram) from one integration.

## 5. UI/UX benchmark patterns (described, not copied)
- Home page as stacked horizontal rows: recently played, new, popular, editor picks, personalised "For You" (Agame), daily games (Arkadium, Coolmath).
- Persistent left or top genre navigation with "All categories" and tag clouds (CrazyGames, Y8, Kongregate).
- Game page: player above the fold, fullscreen button, like/dislike counts, controls block, developer credit, "more by this developer", similar games, FAQ-style description for SEO (Poki, CrazyGames).
- Search panel returning grouped results (categories vs games) before full results (Agame, GamesGames).
- Random game / "Surprise me" button (Arkadium, Play123).
- Night mode toggle (Lagged).
- Age gate before content (Agame, GamesGames); separate kids subdomain (Poki, CrazyGames, Agame).
- Badge of the day as daily retention hook (Kongregate).
- AI guide assistant on the portal (Play123 PlayBuddy).

## 6. Business models observed (with sources)
- Display/interstitial/rewarded ads with developer revenue share: Y8 50% (developer.y8.com); Lagged 50% AdSense (lagged.dev); CrazyGames revenue share at Full Launch (docs.crazygames.com); GameMonetize self-reported USD 1.5-3 per 1000 ad views (gamemonetize.com); Gamezop partners 50% (business.gamezop.com).
- Subscriptions: Arkadium Plus (ad-free, exclusive games, gems discount; arkadium.com blog); Coolmath subscription (support links on homepage; price only via third party); Newgrounds Supporter "minimal advertising" (newgrounds.com/wiki/about-newgrounds); Addicting Games Game Pass USD 2.49/mo (Destructoid 2020, current status Not verified).
- Virtual currency / IAP: Arkadium gems; Kongregate Kreds; CrazyGames IAP for selected games; Roblox Robux + DevEx.
- Paid games and bundles: itch.io.
- B2B licensing and white-label: MarketJS (USD ~999-15,999 per game), Famobi, GameDistribution, Playtouch, Gamezop, Arkadium (powers media sites).
- Asset/source marketplaces: CodeCanyon, GameDev Market, Unity Asset Store; free CC0 (Kenney).
- Sweepstakes: Arkadium (rules page). Out of scope for us if it edges toward prize gambling.

## 7. Gap analysis (planned modules vs market)
- Covered well by market and in our plan: homepage/discovery, taxonomy/search, game details, universal player, developer portal/SDK, ads.
- Under-served in the market (opportunity): XP/achievements ledger across games, tournaments/quests, accessibility statements and filters, transparent rights register, family/education mode with policy.
- Market has, our list lacks explicit modules: see section 9.

## 8. Candidate USPs with honest overlap notes
| Candidate USP | Who already has something similar | Honest note |
|---|---|---|
| Daily challenge / daily games | Kongregate Badge of the Day; Arkadium, Coolmath, Play123, Addicting Games daily sections; 247 Games daily challenges (newsletter) | Not unique; differentiate via cross-game streaks |
| AI game guide | Play123 PlayBuddy; GDevelop AI tutor (creators) | Exists; must be safe and useful to stand out |
| Cloud saves | CrazyGames and Y8 SDKs; GamePix account; Newgrounds API (cloud saves not verified) | Table stakes for accounts |
| Multiplayer invite links | CrazyGames SDK friend invites; Discord Activities; Telegram | Not unique |
| Developer playtesting | Poki Playtesting; CrazyGames Basic Launch | Exists at leaders; transparency of metrics could differ |
| Cross-game XP/levels | Not verified at any of the 20 benchmarks | Most promising, but verify Kongregate/Armor Games before claiming uniqueness |
| Tournaments | Not verified at the 20 benchmarks; GAMEE historically (Not verified now) | Promising; needs anti-cheat |
| Rights register / originals provenance | Not observed publicly anywhere | Internal capability; can be a trust signal |
| Accessibility filters | itch.io only | Strong, low-cost differentiator for portals |
| No real-money / no casino content | Coolmath (no IAP/violence) ; SilverGames shows opposite | Positioning, not a feature |

## 9. NEW REQUIREMENT CANDIDATES
Features observed at competitors that are not explicitly named in our planned modules list. Priority: P0 must-have at launch ... P4 nice-to-have later.

| # | Candidate | Platforms | Evidence URL | Priority |
|---|---|---|---|---|
| 1 | Staged launch (limited-audience soft launch with play thresholds before full release) | CrazyGames (Basic -> Full Launch), Poki (playtesting) | https://docs.crazygames.com/ | P1 |
| 2 | Content safety and age-appropriateness review policy (published) incl. restricted chat phrases | Coolmath Games | https://www.coolmathgames.com/de/node/240287 | P0 |
| 3 | Age gate / year-of-birth prompt and parent/guardian fields | Agame, GamesGames, Kongregate | https://www.agame.com/ | P0 |
| 4 | Consent / privacy preference centre (cookie consent, Do Not Sell) | CrazyGames, Agame, Addicting Games, 247 Games | https://www.247games.com/ | P0 |
| 5 | Bug report / player feedback per game | Poki, Friv | https://poki.com/en/g/subway-surfers | P1 |
| 6 | Accessibility-features and input-method filters for games | itch.io, Addicting Games (controller tag) | https://itch.io/games/html5 | P1 |
| 7 | AI-assistance disclosure label for games | itch.io, Addicting Games | https://itch.io/games/html5 | P1 |
| 8 | Device/orientation/engine metadata on game pages and orientation filter | CrazyGames, Friv | https://www.crazygames.com/game/smash-karts | P1 |
| 9 | Developer submission cooldowns / resubmission rules | Y8 | https://developer.y8.com/ | P2 |
| 10 | Multi-platform publishing bridge (one SDK out to YouTube Playables, Discord, Telegram, other portals) | Playgama Bridge, GamePush | https://playgama.com/ | P2 |
| 11 | Random game / "Surprise me" | Arkadium, Play123 | https://www.arkadium.com/ | P3 |
| 12 | Night/dark mode | Lagged (Poki explicitly light-only) | https://lagged.com/ | P3 |
| 13 | Game jams hosting | itch.io, Newgrounds | https://itch.io/games/html5 | P3 |
| 14 | Devlogs on developer pages | itch.io | https://itch.io/games/html5 | P3 |
| 15 | Virtual currency (gems) with subscriber discounts | Arkadium, Kongregate (Kreds) | https://arkadium.com/blog/arkadium-plus-subscription-explained | P4 (risk: keep clear of real-money mechanics) |
| 16 | Subscriber-exclusive games tier | Arkadium, Addicting Games (2020) | https://www.arkadium.com/ | P3 |
| 17 | Blocked-network / school mirror domain | Friv (friv4school.com) | https://www.friv.com/help.html | P4 (needs policy review) |
| 18 | Developer analytics API | Y8 (Game Analytics API), Poki | https://docs.y8.com/docs/api | P1 |
| 19 | Branded/advergame and reskin service for B2B clients | Famobi, MarketJS, CoolGames, Playtouch | https://www.marketjs.com/ | P3 |
| 20 | Telco/VAS portal and carrier billing | Famobi, MarketJS case studies, Playtouch | https://playtouch.net/ | P3 |
| 21 | Newsletter / email re-engagement | 247 Games | https://www.247games.com/ | P2 |
| 22 | Community links (Discord) and code of conduct | Lagged, Kongregate, Gameflare | https://www.kongregate.com/ | P2 |
| 23 | Sweepstakes / prize promotions rules | Arkadium | https://www.arkadium.com/ | P4 (legal review; avoid gambling-like mechanics) |
| 24 | Game-certification test suite for developers before submission | YouTube Playables, CrazyGames Preview tool | https://developers.google.com/youtube/gaming/playables | P1 |

Note: several of these could be folded into existing modules (e.g. 3, 4 into accounts/profiles or accessibility/family; 1, 9, 24 into QA/publishing lifecycle). They are listed because none is named explicitly in the planned module list.

## 10. Limitations
- WebFetch returns model-summarised text, sometimes from cache; absence of a feature in the extraction is not proof of absence. FEATURE_MATRIX uses "Not available" only with clear evidence; the single case is Poki dark mode (page declares a light-only colour scheme).
- Armor Games and Newgrounds /games could not be fetched; MSN Games blocked by robots rules; GamePush redirect not followed.
- No traffic or revenue estimates were researched; figures quoted are operators' self-reported claims.
- Pricing for Coolmath and current status of Addicting Games Game Pass are Low confidence.
