# QA and release checklist

## Every change
- [ ] `pnpm -r typecheck` and `pnpm test` pass
- [ ] `pnpm test:e2e` passes (desktop + mobile)
- [ ] No new axe violations
- [ ] Requirements register status updated with test ids

## Release
- [ ] CI green on main
- [ ] Security review items closed or accepted
- [ ] Legal pages approved (no "draft" labels)
- [ ] Backups and incident runbook verified
- [ ] Owner approval recorded for deployment
