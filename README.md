[![make.fun](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/kayfreegpt/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/kayfreegpt/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01)

# Token Radar | Launch research desk

Run `node main.ts --input <kit>/input --output out` on Node 22.18 or later. Open `out/dashboard/index.html` locally. Runtime dependencies are limited to Node's standard library and the official vendored dossier builder.

The board covers the full sealed snapshot. Its four lanes distinguish the official watchlist, additional discovery candidates, protocols with a recorded token and products needing structural review. Discovery is a screen using the available fields; the snapshot omits parent relationships. Global ranks use positive observed market caps when available and conditional market-cap estimates elsewhere.

## Reproduce the model

Split positive-price records by SHA-256 of lowercase Gecko ID (symbol, then slug as fallback) modulo five. Hold fold 4 aside. On each of folds 0 and 1, fit on the other non-audit folds. Fit the log residual of market cap against (TVL / $1M) raised to a fixed exponent. Blend the category median residual with the global median using n/(n+6). Candidate exponents are 1 and 0.5. The activity variant scales by bounded weekly growth and tracking age. Missing growth and age have neutral factors. The global baseline uses exponent 1 with no adjustments.

Keep a candidate only if its median absolute log error beats the baseline on both selection folds. Choose the lowest sum of those errors, audit once on fold 4, then refit using all positive-price rows. The dashboard reports exp(median absolute log error): 2× means a typical absolute price miss by a factor of two in either direction. The audit is cross-sectional; it cannot establish future launch accuracy.

## Read the economics

Token share uses other rows in the same category and tracking-age band (unknown, under one year, one to under three years, or older). Six pseudo-observations at the smoothed overall leave-one-out token rate stabilize small cohorts. It is descriptive token prevalence.

The interactive scenario uses that share as an assumed launch rate, multiplied by editable conditional wallet eligibility and hypothetical reward. Net per active hour deducts the displayed fee/slippage budget and 5% annual opportunity cost, then divides by labor hours. Inputs are illustrative, principal is exposed, and a real action requires checking current terms. No transaction is executed.
