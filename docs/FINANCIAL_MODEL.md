# Financial model (assumption framework)

Nothing here is a forecast. Replace assumptions with measured cohort data as it arrives.

## Formulas (charter §36)
- Monthly filled ad impressions = DAU × sessions/day × eligible ad opportunities/session × 30 × fill rate
- Gross ad revenue = impressions / 1000 × effective CPM
- Retained revenue = gross × retained share (after provider/network share)
- Operating result = retained + other revenue − (hosting + CDN + DB + staff + content + support + tooling + compliance)
- Cost per session = monthly infra cost / monthly sessions

## Scenario inputs (to validate)
| Input | Conservative | Base | Optimistic | Source |
|---|---|---|---|---|
| DAU at month 12 | 2,000 | 10,000 | 40,000 | assumption |
| Sessions/day per DAU | 1.5 | 2.0 | 2.5 | assumption |
| Eligible ad opportunities/session | 0.5 | 0.8 | 1.0 | policy choice |
| Fill rate | 50% | 70% | 85% | assumption |
| Effective CPM (blended, USD) | 0.30 | 0.80 | 2.00 | assumption; varies hugely by country |
| Retained share | 60% | 70% | 80% | network terms TBD |
| Infra cost/month (USD) | 60 | 150 | 500 | estimate for managed Postgres + small compute + CDN |

## Base-case illustration (month 12, not a forecast)
Impressions = 10,000 × 2.0 × 0.8 × 30 × 0.7 = 336,000 → gross = $268.8 → retained ≈ $188/month. Implication: ads alone will not fund a team at this scale; licensing originals to partners and B2B (white-label/telecom) are the more plausible early revenue, which is why originals and the distribution network rank high on the roadmap.

## Current spend
$0. No paid services have been purchased. Any spend requires owner approval.
