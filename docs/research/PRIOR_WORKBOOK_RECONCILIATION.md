# Prior competitor workbook reconciliation (RES-008)

Source: `HTML5_Gaming_Competitor_Feature_Audit.xlsx`, supplied by the owner on 2026-12-12 (copy in `docs/research/prior-workbook/`). Research date in workbook: 2026-12-11; 20 benchmark sites; 84 sampled features (workbook: 39 covered in prompt, 29 partial, 12 missing, 4 deferred).

## Result
- **All 84 features map to the register.** 80 were already there; 4 rows were added (DIS-043, USR-022, UX-013, MKT-011). Checked by `python3 scripts/check_workbook_mapping.py`.
- The workbook's 12 "Missing" and 29 "Partial" items are the same 41 gaps (GAP-M01..M12, GAP-P01..P29) that the new research had already found and added to the register.
- Where things stand now: **14 built and tested, 18 partly built, 49 planned, 3 deferred.**
- USR-010 (password recovery) is now marked Tested, because USR-019 covers it.
- The workbook's caveats still apply: public pages only, with no signed-in or gameplay checks. Agame, GamesGames and Friv could not be accessed. The workbook's priorities are proposals.

## Full mapping
Machine-readable: `docs/requirements/WORKBOOK_MAPPING.csv`.

| ID | Feature | Workbook status | Register IDs | Now |
|---|---|---|---|---|
| F01 | Instant browser play | Covered | PLY-001 STU-001 | Built and tested |
| F02 | Game categories and tags | Covered | SRC-001 SRC-002 | Partly built |
| F03 | Search and autocomplete | Covered | SRC-003 SRC-004 | Built and tested |
| F04 | Popular, new and featured games | Covered | DIS-012 DIS-013 | Partly built |
| F05 | Multiplayer and local two-player catalogue | Covered | DIS-019 SRC-008 SOC-002 | Planned |
| F06 | Original and exclusive games | Covered | DIS-021 STU-001 | Partly built |
| F07 | Game series and franchise pages | Partial | DIS-038 | Planned |
| F08 | Alphabetical A–Z index | Missing | DIS-037 | Built and tested |
| F09 | Orientation filters | Partial | SRC-007 | Built and tested |
| F10 | Time-based discovery | Covered | DIS-040 SRC-007 | Built and tested |
| F11 | Mood / experience collections | Covered | DIS-040 | Built and tested |
| F12 | AI game discovery | Covered | INN-001 REC-001 | Planned |
| F13 | Educational and skill collections | Covered | SRC-001 | Built and tested |
| F14 | Retro collections | Partial | DIS-027 | Planned |
| F15 | Flash emulation / legacy preservation | Deferred | DIS-043 | Deferred |
| F16 | Personal public playlists | Covered | INN-004 DIS-014 | Planned |
| F17 | Game ratings and voting | Covered | GD-016 | Planned |
| F18 | Age ratings and filtering | Covered | USR-017 SRC-008 GD-004 | Partly built |
| F19 | Date-range and feature filters | Partial | SRC-009 | Partly built |
| F20 | Dynamic new / updated / trending badges | Partial | DIS-033 DIS-034 | Partly built |
| F21 | Cross-device cloud saves | Covered | PLY-024 PLY-025 | Partly built |
| F22 | Local guest progress and explicit reset | Partial | USR-006 USR-022 | Partly built |
| F23 | Game tutorials and walkthrough videos | Covered | GD-014 | Planned |
| F24 | Game videos and player-submitted walkthroughs | Partial | SOC-017 | Planned |
| F25 | Game-specific hints and help | Covered | PLY-019 | Built and tested |
| F26 | Reveal letter / word / puzzle; error toggles | Missing | PLY-019 PLY-020 | Partly built |
| F27 | Alternate modes and variants in one player | Partial | PLY-021 | Planned |
| F28 | Daily puzzles and challenges | Covered | TRN-001 | Built and tested |
| F29 | Past daily puzzle archive | Missing | TRN-002 | Built and tested |
| F30 | Daily plus unlimited practice modes | Partial | PLY-022 PLY-018 | Built and tested |
| F31 | Accounts, profiles and avatars | Covered | USR-002 USR-014 | Partly built |
| F32 | Favourites and personal game history | Covered | GD-006 DIS-016 | Built and tested |
| F33 | Per-game leaderboards and personal bests | Covered | SCR-005 GD-013 | Partly built |
| F34 | Time-window leaderboards | Covered | SCR-005 SCR-007 | Partly built |
| F35 | Cross-game normalized ranking | Partial | SCR-008 | Planned |
| F36 | Achievements, badges and XP | Covered | GAM-001 GAM-004 | Built and tested |
| F37 | Daily featured badge / bonus | Partial | GAM-008 | Planned |
| F38 | Friends, invitations and room joins | Covered | SOC-001 SOC-002 SOC-004 | Planned |
| F39 | Community discussions and forums | Partial | SOC-013 | Planned |
| F40 | Developer follows and activity feeds | Covered | GD-018 SOC-012 | Planned |
| F41 | Community contributor recognition | Partial | SOC-015 | Planned |
| F42 | Community voting on unpublished submissions | Missing | SOC-018 | Planned |
| F43 | Reputation-weighted voting | Missing | SOC-019 | Planned |
| F44 | User-generated game images / outfits | Partial | SOC-016 | Planned |
| F45 | Creator vanity profile URLs | Partial | DEV-001 | Planned |
| F46 | Newsletter and daily game email | Partial | SEO-005 OPS-006 | Planned |
| F47 | Daily non-game editorial content | Missing | DIS-028 | Planned |
| F48 | Parent and educator resource hub | Partial | UX-009 | Partly built |
| F49 | Advertising revenue sharing | Covered | MON-001 MKT-005 | Planned |
| F50 | Ad-free premium subscription | Covered | MON-003 | Planned |
| F51 | Exclusive subscriber games and perks | Covered | MON-009 | Planned |
| F52 | In-game cosmetic purchases | Partial | MON-005 | Planned |
| F53 | Consumable hints / noncash currency packs | Partial | MON-006 GAM-009 | Planned |
| F54 | Pay-what-you-want pricing | Missing | MKT-003 | Planned |
| F55 | Multi-creator bundles and sales | Missing | MKT-004 | Planned |
| F56 | Configurable creator revenue share | Partial | MKT-005 | Planned |
| F57 | Creator storefront and page customization | Partial | MKT-002 | Planned |
| F58 | Private access keys and reviewer builds | Missing | DEV-011 | Planned |
| F59 | Preorders, crowdfunding and paid early access | Deferred | MKT-011 | Deferred |
| F60 | Downloadable game products and assets | Deferred | MKT-001 | Planned |
| F61 | Game submission and version publishing | Covered | DEV-003 DEV-004 | Planned |
| F62 | SDK for scores and achievements | Covered | DEV-020 PLY-004 | Built and tested |
| F63 | SDK advertising integration | Covered | MON-001 DEV-020 | Partly built |
| F64 | Private playtests and recordings | Covered | INN-012 DEV-016 | Planned |
| F65 | Audience-fit and conversion testing | Partial | DEV-018 | Planned |
| F66 | Soft launch, full launch and rollback | Covered | DEV-016 DEV-004 | Planned |
| F67 | Developer studio/team accounts | Partial | DEV-002 | Planned |
| F68 | SDK inspector and integration diagnostics | Missing | DEV-008 PLY-023 | Partly built |
| F69 | Managed multiplayer networking toolkit | Partial | DEV-010 | Planned |
| F70 | Developer-scoped arbitrary data storage | Missing | DEV-009 | Planned |
| F71 | Developer analytics and device reports | Covered | DEV-006 | Planned |
| F72 | Game jams | Covered | DEV-015 | Planned |
| F73 | Devlogs and creator updates | Partial | DEV-012 | Planned |
| F74 | Licensed game embeds and publisher API | Covered | MKT-006 MKT-007 | Planned |
| F75 | Localization and regional catalogue | Covered | I18N-001 | Planned |
| F76 | Accessibility statement and audit | Covered | UX-013 UX-002 UX-003 | Partly built |
| F77 | Game support and issue reporting | Covered | GD-009 OPS-005 | Partly built |
| F78 | Press kit and media assets | Partial | SEO-006 | Planned |
| F79 | Simulated casino / adult catalogue | Deferred | RST-002 RST-003 | Deferred |
| F80 | User identity verification API for games | Partial | DEV-007 | Planned |
| F81 | Editorial quality / platform score | Partial | DEV-017 | Planned |
| F82 | Live hosted puzzle solving events | Partial | SOC-020 | Planned |
| F83 | Stars and local game statistics | Covered | GD-013 USR-015 | Partly built |
| F84 | School classroom pilot / teacher tools | Missing | UX-010 | Planned |
