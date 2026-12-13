# Admin modules (ADM-008)

The charter (§26) lists 27 admin modules. Each one that exists today is API-backed, role-gated and audited with a reason.
Modules whose underlying feature does not exist yet are not faked: they are tracked under the phase that builds the feature (ADR-017).

Roles: **admin** can do everything. **editor** can run day-to-day tools (content, moderation, support) but cannot change roles, settings, flags, see emails, or purge.

| Module | Status | Where | Notes |
|---|---|---|---|
| Users | Built (Phase 3) | `/admin/users`, suspend, unsuspend | Search, account summary, suspension with reason shown at sign-in, sessions revoked |
| Staff | Built (Phase 3) | `/admin/users/:id/role` | Admin only; last admin cannot be removed; role change signs the person out |
| Categories | Built (Phase 2) | `/admin/categories` | Delete refused while games use a category |
| Homepage | Built (Phase 2) | `/admin/homepage` | Order, titles, visibility |
| Banners | Built (Phase 2–3) | `/admin/banners`, trash | Scheduling, internal links only, soft delete |
| Collections | Built (Phase 2–3) | `/admin/collections`, trash | Playlists and editor picks, soft delete |
| Leaderboards | Built (Phase 3) | `/admin/leaderboards/:slug/reset`, `/admin/scores` | Reset with snapshot, score review and removal |
| Achievements | Partly built | `rewards.ts` catalogue | Achievements are defined in code with their games; editing rules in admin is Phase 4 (ADM-010) |
| Rewards | Built (Phase 2–3) | `/admin/settings/rewards`, `/admin/ledger` | XP only; history and rollback |
| Moderation | Built (Phase 2–3) | `/admin/reports`, `/admin/appeals`, bulk | Game reports, score appeals; chat/community moderation is Phase 4 (ADM-010) |
| Support | Built (Phase 3) | `/admin/support` | Priority queue, replies notify the player |
| A/B tests | Built (Phase 3) | `/admin/experiments` | Guardrail stops an experiment automatically |
| Analytics | Built (Phase 3) | `/admin/analytics` | Consent-based, no third-party trackers |
| Health | Built (Phase 3) | `/admin/health` | Database, process, queues, play and load numbers |
| Privacy requests | Built (Phase 2–3) | self-service export/delete; `privacy` support category | Privacy tickets are high priority in the support queue |
| Feature flags and settings | Built (Phase 2–3) | `/admin/flags`, settings history | Rollback to any earlier version |
| Exports and bulk tools | Built (Phase 3) | `/admin/export/*.csv`, bulk endpoints | ADM-009 |
| Tournaments | Phase 4 (ADM-010) | | Needs the tournaments feature (TRN-*) |
| Events calendar | Phase 4 (ADM-010) | `docs/LIVE_OPS_CALENDAR.md` today | Weekly events run automatically; an editable calendar comes with tournaments |
| Notifications (broadcast) | Phase 4 (ADM-010) | | Per-player notifications exist; staff broadcasts need consent and frequency rules |
| Subscriptions | Phase 5 (ADM-011) | | No paid features exist; needs owner approval |
| Ads | Phase 5 (ADM-011) | | No ads exist; needs owner approval and a provider agreement |
| Licensing | Phase 5 (ADM-011) | licence gate on publish | Licence records in admin come with third-party games |
| Reconciliation | Phase 5 (ADM-011) | | Only meaningful once there is revenue |
| Contracts | Phase 5 (ADM-011) | | Provider and developer agreements |
| Developers | Phase 6 (ADM-012) | | Needs the developer portal |
| Publishers | Phase 6 (ADM-012) | | Needs the developer portal and distribution |
| CMS / SEO | Phase 7 (ADM-013) | info pages in `lib/pages.ts` | Editable pages come with languages |
| Languages / tenants | Phase 7 (ADM-013) | | Needs i18n and white-label |
