# Token Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/kayfreegpt/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/kayfreegpt/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Entry for the [Token Radar bounty on make.fun](https://make.fun/bounty/token-radar-01).

A pre-token launch radar: it ranks all 758 protocols in the sealed snapshot
by an implied token value and prices the work of farming each one.

## How the value is estimated

A cohort-multiple model, fit only on the 128 protocols that record a
positive market cap:

- Each candidate is a log-linear rule: implied value grows with TVL at an
  exponent, times a category multiple. The category multiple is the median
  log ratio of market cap to TVL among priced peers in the category, shrunk
  toward the global median by n / (n + 6).
- Four shapes compete: a global multiple, a category multiple, a category
  scale (exponent 0.5), and the scale plus a small activity nudge from
  seven-day growth and tracking age. They are scored on two held-out folds
  (21 and 21 records, split by a token-identity hash); the winner must beat
  the global baseline on both.
- The winner is checked once on an untouched audit fold (33 records), then
  refit on all 128 priced records. Protocols that already record a market
  cap keep it as their implied value; the rest get the model's estimate.

## Lanes

- **Watchlist** (40): the snapshot's own watchlist.
- **Recorded token** (416): a token symbol is recorded.
- **Discovery** (158): no token recorded, no structural flag.
- **Structural review** (144): no token recorded, but the name or category
  marks it as a wrapped, staked, bridged, versioned or exchange-branded
  product that needs a structural read first.

## Farm economics

Each row carries a budget: a tiered principal, a round-trip fee and slippage
allowance, a carry cost at 5% a year over the lockup days, and the active
minutes. The peer token share (same category and age band, smoothed with
six global-prior pseudo-observations) stands in for the chance a token ever
appears, so the dashboard can price a scenario: expected award minus cost,
per active hour, and the break-even award. A protocol whose token already
trades gets a verification-only budget of ten minutes and no capital.

## Files

- `main.ts` — entrypoint: reads the snapshot, scores the board, writes
  `board.json`, `data.js`, the dashboard, the screenshots and `dossier.json`.
- `lib/radar.ts` — the model, the lanes, the peer share and the budgets.
- `dashboard/` — the static page (no network): board, filters, protocol
  detail, scenario inputs and the model audit.
