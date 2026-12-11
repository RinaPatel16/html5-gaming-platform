# Incident runbook (draft)

1. Detect: /health, error logs with correlation id.
2. Triage severity (S1 outage / data, S2 feature, S3 cosmetic).
3. Mitigate: feature flags in admin (disable game, leaderboards, daily); revert deploy.
4. Communicate to owner; record in audit log.
5. Post-mortem within 5 days; add test.
Cheating report: hide score via admin game patch, review session replay.
