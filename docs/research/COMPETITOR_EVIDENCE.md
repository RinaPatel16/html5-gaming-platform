# Competitor Evidence Log

Date checked: 2026-12-11 (all entries). Method: WebFetch (page converted to text and summarised) and WebSearch. Direct curl was blocked by the network proxy (HTTP 403), so no raw HTML was inspected. Several WebFetch results were served from a fetch cache ("stored copy"); the retrieval time is noted where the tool reported it. No accounts were created, no logins used, no screenshots taken.

Legend
- Observed = seen in the fetched page text.
- Documented = stated in official docs, press releases or the operator's own blog.
- Inferred = our interpretation; labelled as such.
- "Not observed" means the text extraction did not show it. It does NOT mean the feature is absent.

Caveat on quotes: quotes are as returned by the fetch tool's summariser (short excerpts). They should be re-checked against the live page before being used externally.

---

## Part A - 20 mandatory consumer benchmarks

### 1. CrazyGames
- URL: https://www.crazygames.com/ | Category: consumer portal | Access: fetched (homepage, game page /game/smash-karts, docs.crazygames.com). Curl blocked.
- Observed: genre nav (Action, Puzzle, ...); popular tags; "Recently played"; Leaderboards section; Multiplayer nav; footer "Kids site", "Info for parents", "Developers", "Preferences", "All games"; Spanish/French/German sites; mobile apps; "Premium Perks" section. Game page: like/dislike counts, Share, description, controls, "Play next" and "More Games Like This", developer credit, rating, tag chips, device/orientation/engine info, release date.
- Not observed: search box, login, favourites, fullscreen button, comments, report bug (not visible in text extraction).
- Documented (docs.crazygames.com): SDK sections video ads, banners, game, user, data, in-game purchases, leaderboards; "Save game progress in the cloud easily"; "Engage gamers with in-game friend invites"; QA review; Basic Launch (7-21 days, limited audience) then Full Launch with revenue share; in-game purchases for selected games only.
- Inferred: user accounts exist (SDK "user" module + "account integration" requirements).
- Evidence: "take a look at our game developer platform if you're interested in submitting a game" (homepage); "You can also install CrazyGames as a mobile app, both on Android and on iOS" (homepage); "carefully reviewed by our QA team" (docs.crazygames.com).
- Limitations: revenue share rate not stated; premium pricing not found. Game page release date shown inconsistently (May vs March 2020).
- Confidence: High.

### 2. Poki
- URL: https://poki.com/ | Access: fetched (homepage, /en/g/subway-surfers, developers.poki.com).
- Observed: category links and "All Categories"; "Play together" multiplayer section; Multiplayer, 2 Player, .io categories; footer "Poki Kids" (kids.poki.com), "Poki for Developers", Blog, Jobs. Meta "color-scheme: only light" (no dark mode). Game page: Fullscreen button, like/dislike, "Report a bug", controls, "Games like ...", "Popular this week", "More games by this developer", developer credit, rating.
- Not observed: search, login, favourites, recently played, premium, tags, app.
- Documented (developers.poki.com): free Poki Playtesting with real-player feedback and analytics; in-house QA, monetisation, player acquisition, brand protection; self-reported ~100M monthly players, 1B+ monthly gameplays.
- Evidence: "get paid in just a few steps" (developers.poki.com).
- Limitations: revenue share and SDK details not on landing page. Game page dates conflict (2019 vs 2018).
- Confidence: High.

### 3. Y8
- URL: https://www.y8.com/ | Access: fetched (homepage, developer.y8.com via redirect from /revshare, docs.y8.com/docs/api).
- Observed: categories incl. "Kids & Educational"; Top Tags/All Tags; Top searches and /search; password reset; "Recently played games"; "Top Players & Highscore"; local and online multiplayer lists; "Y8 Original Games".
- Documented: 50% of eligible in-game ad revenue to developers (Y8 Managed Partnership; AdSense for Platforms option); SDK covers ads, cloud saves, leaderboards, achievements, player accounts (only ads mandatory for monetisation); studio-based developer portal; review of loading, performance, SDK, content; resubmission cooldowns (6h to 5 days); Game Analytics API; OAuth2 account API. Community forum exists (forum.y8.com, from search results).
- Evidence: "Beat their score!" (homepage); Y8 API "application level features like achievements on top of the session based auth" (docs.y8.com).
- Limitations: footer, language selector not visible in extraction.
- Confidence: High.

### 4. Friv
- URL: https://www.friv.com/ | Access: fetched (homepage, /help.html). Prior audit trouble not reproduced.
- Observed: A-Z index and genre filters incl. Landscape/Portrait and Math; daily widgets (puzzles, jokes); "Feedback" form; multilingual notice (EN/ES/PT/PL); footer Help, About, FAQs, "Fakes", "Old Friv"; a Spanish-language pop-up promoting a different games site.
- Documented (help page): most games licensed from independent developers, some exclusive; Flash games emulated where possible; friv4school.com alternative for blocked networks.
- Evidence: "we actually make very few games ourselves" (friv.com/help.html).
- Limitations: no search/login seen; absence not proven.
- Confidence: Medium.

### 5. Lagged
- URL: https://lagged.com/ | Access: fetched (homepage, lagged.dev).
- Observed: categories with game counts; "new/hot/top rated" labels; search menu; "Games with achievements" and "Your unearned achievements"; Two Player category; "over 20 different languages" plus selector; Nightmode toggle; "Join our Discord"; Developers link.
- Documented (lagged.dev): JavaScript SDK, Unity plugin, Construct 3 addon; interstitial and reward ads; achievements; "50% revenue share with Google Adsense"; BrainPlay sister site for quizzes/puzzles.
- Confidence: High.

### 6. Kizi
- URL: https://kizi.com/ | Access: fetched (homepage).
- Observed: categories incl. Kids; search; "Login / Signup"; "Favorite Games" and "Top Favorite Games"; "RECENT" label; Multiplayer/.io; footer DEVELOPERS, ADVERTISERS; Android app mention.
- Not observed: tags, leaderboards, premium, languages.
- Confidence: Medium.

### 7. Agame
- URL: https://www.agame.com/ | Access: fetched (homepage). Prior audit trouble not reproduced.
- Observed: categories with subcategories; search panel returning Categories and Games; "create an account" to make friends; "FAVORITE GAMES"; Multiplayer/2 Player/.io/MMO; "Agame Kids"; 6 language sites; year-of-birth age gate; sections "Editor's Picks", "Recommended Games", "For You"; footer Ad Choices, Cookie Consent.
- Documented: "Copyright (c) 2026 SPIL GAMES" (footer).
- Confidence: Medium.

### 8. GamesGames
- URL: https://www.gamesgames.com/ | Access: fetched (homepage). Prior audit trouble not reproduced.
- Observed: categories/subtopics; search panel; age gate; "Join for free" and GamesGamesConnect login; favourites shown after login; 12 regional sites; Spil Games copyright.
- Evidence: "log in to see your favorited games here!" (homepage).
- Confidence: Medium.

### 9. Coolmath Games
- URL: https://www.coolmathgames.com/ | Access: fetched (homepage, review-policy page /de/node/240287).
- Observed: categories (Strategy, Logic, Numbers ...), Daily Games; Search; Log In and Profile; Multiplayer/2 Player; Parents link, Coolmath4Teachers/Parents; "Subscription FAQ" and "Subscription Support"; "Download Our Apps"; footer Accessibility, Developers, Blog.
- Documented (review page, German): every game reviewed by staff; no violent/shooter games; no in-app purchases; multiplayer chat limited to pre-approved phrases and emojis.
- Search-only: third-party aggregator subger.com lists "Coolmath Premium" around USD 9.99/month or 59.99/year - Low confidence, not official.
- Evidence: "a brain-training site for everyone" (homepage).
- Confidence: High (features), Low (pricing).

### 10. Armor Games
- URL: https://armorgames.com/ | Access: blocked (WebFetch client_error); search-only + Wikipedia.
- Documented (Wikipedia, cached 2026-11-23): free portal with 1000+ HTML5 games, Flash via Ruffle; developers upload and maintain their own games; some games have achievements; users can chat and create profiles; Armor Games Studios publishes on Steam/console/mobile; 2019 data breach; 2024 publishing layoffs.
- Search-only: armorgames.com/news/top-five-most-difficult-quests and /category/ URLs exist (suggesting quests and categories) - inferred.
- Limitations: nothing observed directly.
- Confidence: Low.

### 11. Kongregate
- URL: https://www.kongregate.com/ | Access: fetched (homepage).
- Observed: Hot/Featured/New, genre tags, "All Tags"; search; sign-in/sign-up incl. Facebook login, age and parent/guardian fields; "Badge of the Day" and Kongpanion reward; star ratings and play counts; "Become a Developer"; "Purchase Kreds"; "Install Kongregate" home-screen prompt; Code of Conduct; Discord link; "Celebrating 20 years".
- Documented (press 2020: PC Gamer, GameSpot, Engadget): stopped accepting new games and closed forums/chat in 2020.
- Inferred: developer submissions may have partly reopened (homepage link) - Not verified.
- Confidence: Medium.

### 12. Newgrounds
- URL: https://www.newgrounds.com/games | Access: blocked (client_error) for /games; wiki pages fetched.
- Documented (newgrounds.com/wiki): Newgrounds.io API with medals and scoreboards ("compete for a top spot"); site-locking; reviews; Audio and Art Portals; "numerous events and jams"; Supporter members "browse with minimal advertising"; HTML5 game uploads.
- Search-only: forum (BBS) topic URLs present.
- Confidence: Medium.

### 13. itch.io
- URL: https://itch.io/games/html5 | Access: fetched.
- Observed: filters Platform, AI Assistance, Price, When, Genre, Input methods, Average session length, Multiplayer features, Accessibility features, Type, Misc (Steam keys, jams, demos); sorts Popular, Top sellers, Top rated, Most Recent; Game Jams, Upload Game, Developer Logs, Community, Sales, Bundles, Jobs, Tags, Game Engines; collections.
- Not observed: search box in extraction; pay-what-you-want (well known but Not verified in this pass).
- Evidence: "the indie game hosting marketplace" (itch.io/games/html5).
- Confidence: High.

### 14. Arkadium
- URL: https://www.arkadium.com/ | Access: fetched (homepage, Plus blog).
- Observed: ~40 categories; tabs All/New/Best/Exclusive/Subscribers; Sign in; Daily category and daily puzzle promo; Arkadium Plus and Subscriber-Only category; Shop; "Surprise me!"; "Arkadium for Developers"; claims its games power sections on media sites (USA Today, AARP); Sweepstakes Rules; Game Help Center; EN selector.
- Documented (Plus blog): ad-free, subscriber-only games, bonus gems, 30% off gems, VIP support, 3-day trial; legacy Advantage USD 3.99/mo or 29.99/yr.
- Evidence: "Enjoy your favorite games without disruptive ads" (arkadium.com/blog/arkadium-plus-subscription-explained).
- Confidence: High.

### 15. Addicting Games
- URL: https://www.addictinggames.com/ | Access: fetched (homepage) + Destructoid (2020).
- Observed: ~100 categories; card tags "AI Assisted", "Controller Supported", "High Scores"; "Your Favorites", "Played Games"; ratings with counts; Top 100; multiplayer/.io; Developers: Profiles, FAQ, "Submit your game"; Parents & Guardians; Indie Spotlight, Daily Games.
- Documented (Destructoid, Apr 2020): Game Pass ad-free + early access, USD 2.49/mo billed yearly. Current status Not verified.
- Confidence: High (site), Low (subscription today).

### 16. Play123
- URL: https://www.play123.com/ | Access: fetched.
- Observed: ~37 categories; search; login/register; favourites and recently played for accounts; "Top Players", "With Scores", "Games with Medals"; Daily games; Random Game; ~30 regional sites; "PlayBuddy" AI guide.
- Evidence: "Create an account to add games to your favorites" (homepage).
- Confidence: Medium.

### 17. HTML5Games
- URL: https://html5games.com/ | Access: fetched.
- Observed: categories; Publishers "Buy and license HTML5 games"; Developers "Submit your HTML5 game" (famobi.com); EN/DE/TR; "powered by" Famobi.
- Evidence: meta: "worlds first affiliate program for publishers".
- Confidence: Medium.

### 18. Gameflare
- URL: https://www.gameflare.com/ | Access: fetched.
- Observed: categories with sub-genres; search; login/register; % ratings and play counts; "User activity" with recent comments; Multiplayer; "Games for your website"; sister sites SK/CZ/ES/RU; PC/mobile switch; Discord.
- Confidence: Medium.

### 19. SilverGames
- URL: https://www.silvergames.com/ | Access: fetched.
- Observed: categories incl. Casino and Slots; many tags; "My Games"; favourites saved in browser; 2 Player/MMO; "Submit a game"; ~47 languages; "Responsible gambling" footer link; Scholarship page.
- Evidence: games "can be saved to your favourites list in the browser" (homepage).
- Confidence: Medium.

### 20. 247 Games
- URL: https://www.247games.com/ | Access: fetched.
- Observed: ~22 classic categories (Solitaire, Mahjong, Sudoku); newsletter promising "daily challenges"; Apps link; Press Kit; "Do Not Sell My Personal Information"; owner 247 Games LLC.
- Confidence: Medium.

---

## Part B - Expanded set (lighter pass, 40 platforms)

### Distribution (10)
- GameDistribution - https://gamedistribution.com/ - fetched. White Label Gaming Solution (3K+ puzzle games), Licensed Content (5K+), Direct Game Integration (22K+); Dev Panel; owner Azerion. Quote: "a B2B HTML5 and WebGL games platform". Confidence Medium.
- GamePix - https://www.gamepix.com/ + partners.gamepix.com - fetched. Free account adds Cloud Save, feedback, Favorites; developer/publisher partner programme; SDK docs linked; publishers include telco/app/media. Confidence Medium.
- GameMonetize - https://gamemonetize.com/ - fetched. Ad revenue share, "$1.5-$3 per 1000 ad views" (self-reported), NET 30, SDK, RSS builder, embed codes, free arcade CMS, 38,884 games (self-reported). Confidence Medium.
- Famobi - https://famobi.com/ - fetched. Licensing ("Buy or Rent"), branded games, for "VAS providers, network operators and websites"; partner placements incl. YouTube Playables, Bing Games, Vodafone. Confidence Medium.
- GameSnacks - https://gamesnacks.com/ - fetched. "a Google Service"; AdSense ads; live catalog with categories. Developer intake not described. Confidence Medium.
- Playgama - https://playgama.com/ - fetched. 10,000+ titles; no logins/pop-ups claim; Android app; Playgama Kids; open-source Playgama Bridge SDK publishing to CrazyGames, Poki, Y8, Telegram Playdeck; rewarded video. Confidence Medium.
- SOFTGAMES - https://softgames.com/ - fetched. Instant/social games mainly via Facebook Instant Games; ~2.5M daily players (self-reported); acquired Funday Games instant portfolio Oct 2026. Confidence Medium.
- CoolGames - https://www.coolgames.com/ - fetched. Cloud HTML5 games; branded partnerships (Hasbro, Rovio, Zynga, LINE); owned by Keesing Media Group since 2023. Confidence Medium.
- MarketJS - https://www.marketjs.com/ - fetched. 1000+ licensable games, USD ~999-15,999 tiers; reskins, white-label portals; telco case studies (Digicel, Galaxis). Confidence High.
- Playtouch - https://playtouch.net/ - fetched. 400+ proprietary games; licensing, white-label portals, telco/VAS, super-app SDK, in-car gaming (Stellantis), YouTube Playables, Playzool.com. Confidence Medium.

### Creation / development (10)
- GDevelop - https://gdevelop.io/ - fetched. Open-source no-code engine; AI tutor; one-click export; gd.games; paid Silver/Gold plans; asset store. High.
- Construct 3 - https://www.construct.net/en - fetched. Browser editor, works offline; export to web/desktop/mobile; free online arcade with upload; asset store; education seats. High.
- Unity - https://unity.com/ - fetched. 25+ platforms; Unity 6.7 LTS; Asset Store. Web export details not on homepage. Medium.
- Godot - https://godotengine.org/ - fetched. Free/open source; deploy to web; C# on web requires Godot 3; 4.8 released 2026-12-10. High.
- Phaser - https://phaser.io/ - fetched (cached copy appears 2024-era: v3.85). Canvas/WebGL; Phaser Editor. Current version Not verified. Medium.
- PixiJS - https://pixijs.com/ - fetched. v8.23.0, WebGPU with WebGL fallback, new PixiJS 3D v0.1.0. High.
- PlayCanvas - https://playcanvas.com/ - fetched. WebGL/WebGPU, MIT open-source, collaborative editor, free hosting. High.
- Defold - https://defold.com/ - fetched. Free, source-available, small footprint; Poki listed as target platform. High.
- Cocos Creator - https://www.cocos.com/en - fetched. Cross-platform engine; WeChat mini-game keywords only. Low.
- Babylon.js - https://www.babylonjs.com/ - fetched. Open-source web 3D, v9.0, WebGPU, Playground/editors. High.

### Social / instant (10)
- Yandex Games - https://yandex.com/games/ - fetched. ~24 categories, ~24 languages, Log in, "Activate code", developer partnership link. SDK/revenue share Not verified. Medium.
- FRVR - https://frvr.com/ - fetched. Browser portal ~30 languages; Google Play/App Store apps; Malta. AI creation tools Not observed. Medium.
- GAMEE - https://www.gamee.com/ - fetched (cache date unknown). Now Web3 positioning with GMEE token and ad network; Telegram tournaments Not verified. Low.
- YouTube Playables - developers.google.com/youtube/gaming/playables - fetched. Early access via interest form; Playables SDK, test suite, certification; live in 100+ countries; engines Phaser, Godot, Unity, PixiJS, three.js. High.
- Facebook Instant Games - developers.facebook.com blog 2025-07-31 - fetched. Web Games sunset 2026-09-30; Zero Permissions required for new Instant Games; SDK v8.0. High.
- Telegram Gaming Platform - core.telegram.org/bots/games - fetched. HTML5 games via bots, per-chat high scores, shareScore. High.
- Discord Activities - discord.com/build/embedded-app-sdk - fetched. Embedded App SDK; multiplayer with friends; integrated payments; App Directory. Medium.
- Microsoft Casual Games / MSN Games - msn.com/en-us/play blocked (robots_disallowed). Replaced with zone.msn.com titled "Microsoft Casual Games - The Zone" from search results only. Low.
- AirConsole - https://www.airconsole.com/ - fetched (only device-test stub). "Your smartphones are the gamepads"; 130+ multiplayer games. Low.
- Roblox - create.roblox.com docs - fetched. DevEx (13+, 30,000 Robux minimum), Creator Rewards, developer subscriptions, paid access, rewarded video ads, marketplace. High.

### Marketplaces / developer platforms (5)
- CodeCanyon - codecanyon.net/category/html5/games - fetched. 9,300+ HTML5 game source items, hand-reviewed, Top Authors. High.
- GameDev Market - gamedevmarket.net - fetched. 36,000+ assets, manual review, Pro subscription, sell-your-assets. Medium.
- Unity Asset Store - assetstore.unity.com - fetched. Categories, Publisher Portal, affiliate programme, star ratings, discounts. High.
- GitHub - github.com/topics/html5-game - fetched (cached Nov 2026). 3,422 public repos tagged html5-game. Medium.
- Kenney - kenney.nl/assets - fetched. CC0 assets, attribution optional. Chosen instead of itch.io asset side (itch.io already counted). Medium.

### Enterprise / white-label (5)
- Gamezop Business - business.gamezop.com blog + gamezop.com - fetched. Branded game centre (logo, colours, domain), ~30 min integration claim, partner earns 50% ad revenue, dashboard; sister quiz/astrology/cricket modules. Quote: "boost engagement and revenue". High.
- Xsolla - https://xsolla.com/ - fetched. Web Shop ("Sell direct. Earn more. Own the player relationship."), subscriptions, partner network, offerwall. Medium.
- Azerion - https://www.azerion.com/ - fetched. Ad tech (DSP, Improve Digital), casual gaming, GameDistribution under publishers. Medium.
- Playwire - https://www.playwire.com/ - fetched. Publisher ad monetisation (RAMP), gaming verticals. COPPA/rewarded not on page. Medium.
- GamePush - gamepush.com/en/whitelabel - search-only (redirect not followed). Search title "A game storefront on your website turnkey". Low.

### Replacements / deduplication notes
- Arkadium B2B, Famobi B2B and Playgama Bridge were not counted separately (already counted as Arkadium, Famobi, Playgama). Gamezop counted once under enterprise. Replacements: Azerion, Playwire, Xsolla, GamePush.
- itch.io asset side replaced by Kenney to avoid double counting.
- MSN Games URL replaced by zone.msn.com (search-only).
- Facebook Instant Games: Web Games product sunset on 2026-09-30; Instant Games (Zero Permissions) remain.

## Recheck 2026-12-24 (RES-006)
Second attempt to reach the three benchmarks blocked in the first pass. No content was retrieved, so nothing about these sites is claimed.

| Site | Direct HTTPS from the build environment | Fetch service | Result |
|---|---|---|---|
| Armor Games (armorgames.com) | refused by the environment's network policy (proxy HTTP 403) | client error from the site | still blocked |
| Newgrounds (newgrounds.com/games) | refused by the environment's network policy (proxy HTTP 403) | client error from the site | still blocked |
| MSN Games (msn.com/en-us/play) | refused by the environment's network policy (proxy HTTP 403) | refused: the site's robots.txt disallows automated fetching | still blocked |

Next step: these need a manual visit in a normal browser, or the owner allowing these hosts in the environment's network settings. RES-005 (game page and account-flow audit of 18 benchmarks) has the same dependency and stays Planned.
