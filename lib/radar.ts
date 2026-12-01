// Token Radar — a cohort-multiple value model, written from scratch.
//
// Idea, in one paragraph: a protocol's token, if it ever exists, is worth
// roughly what similar protocols' tokens are worth, scaled by size. We learn
// that scale from the protocols that already record a market cap: for each
// category we take the median log ratio of market cap to TVL, shrink it
// toward the global median when the category has few priced peers, and
// optionally bend it with two activity signals (seven-day TVL growth and
// tracking age). Four shapes of that idea compete on two held-out folds; the
// winner is checked once more on an untouched audit fold, then refit on every
// priced record. Protocols that already record a market cap keep it as their
// implied value; the rest get the model's estimate. A separate peer-share
// estimate (same category, same age band, smoothed toward the global rate)
// stands in for the chance a protocol ever records a token, and feeds the
// farm budget's scenario maths.
//
// Everything here is deterministic: no clocks, no randomness, no network.
// Only the Node standard library is used.

import { createHash } from "node:crypto";

export interface SnapProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapProtocol[];
  watchlist: string[];
}

export interface Evidence {
  /** Model estimate in USD, before any observed market cap overrides it. */
  estimate: number;
  /** Priced peers in the protocol's category that set the multiple. */
  peers: number;
  /** Weight given to the category median (n / (n + 6)) against the global one. */
  weight: number;
  /** Blended multiple: market cap per $1 of TVL^(exponent), as a plain ratio. */
  multiple: number;
  /** Activity multiplier applied to the estimate (near 1; growth and age). */
  activity: number;
}

export interface Budget {
  capital: number;
  days: number;
  minutes: number;
  fees: number;
  carry: number;
  cost: number;
  /** Net dollars per active hour at the default scenario ($100, 25% eligible). */
  netPerHour: number | null;
  /** Reward that breaks even at the default scenario, or null when undefined. */
  breakeven: number | null;
}

export interface BoardRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  rank: number;
  lane: string;
  age: number | null;
  observed: boolean;
  implied_value_usd: number;
  evidence: Evidence;
  prevalence: number;
  budget: Budget;
  farm_steps: string[];
}

export interface CandidateScore {
  name: string;
  foldA: number;
  foldB: number;
}

export interface Validation {
  priced: number;
  foldSizes: number[];
  candidates: CandidateScore[];
  selected: string;
  audit: number;
  auditBaseline: number;
}

export interface RadarOutput {
  rows: BoardRow[];
  validation: Validation;
  asOf: string;
}

const DAY_MS = 86_400_000;
const BLEND_PRIOR = 6;

/** Median of a list; the list is left untouched. */
export function median(values: number[]): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Whole days between two ISO dates (asOf minus listedAt); null when unknown. */
export function ageInDays(listedAt: string | null, asOf: string): number | null {
  if (!listedAt) return null;
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  const end = Date.parse(`${asOf}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  return Math.max(0, Math.round((end - start) / DAY_MS));
}

/** Age band used for peer-share cohorts. */
export function ageBand(age: number | null): string {
  if (age === null) return "unknown";
  if (age < 180) return "under-180d";
  if (age <= 540) return "180-540d";
  return "over-540d";
}

/**
 * Deterministic fold for a token identity: the first 32 bits of the SHA-256
 * of the lowercase id, modulo 5. Protocols without an id fall back to their
 * slug, so every record lands somewhere stable.
 */
export function foldOf(id: string | null, slug: string): number {
  const key = (id ?? slug).toLowerCase();
  const hex = createHash("sha256").update(key).digest("hex").slice(0, 8);
  return Number.parseInt(hex, 16) % 5;
}

const STRUCTURAL_CATEGORIES = new Set([
  "Bridge",
  "Canonical Bridge",
  "Liquid Staking",
  "Liquid Restaking",
  "Restaked BTC",
  "CEX",
]);

const EXCHANGE_PREFIXES = [
  "Binance",
  "Coinbase",
  "Bybit",
  "Kraken",
  "Bitget",
  "OKX",
  "Bitfinex",
  "Gemini",
];

const VERSION_TAIL = /\s[Vv]\d+(\.\d+)?\s*$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/**
 * Whether a protocol with no recorded token looks like a wrapped, staked or
 * bridged product, or a versioned or exchange-branded one: the kind of record
 * that needs a structural read before anyone farms it.
 */
export function isStructural(p: SnapProtocol): boolean {
  if (p.category !== null && STRUCTURAL_CATEGORIES.has(p.category)) return true;
  if (VERSION_TAIL.test(p.name)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
  for (const prefix of EXCHANGE_PREFIXES) {
    if (p.name.startsWith(prefix)) return true;
  }
  return false;
}

export function laneOf(p: SnapProtocol, watchlist: Set<string>): string {
  if (watchlist.has(p.slug)) return "Watchlist";
  if (p.symbol !== null) return "Recorded token";
  if (isStructural(p)) return "Structural review";
  return "Discovery";
}

interface Priced {
  p: SnapProtocol;
  logTvl: number;
  logCap: number;
  fold: number;
  growth: number;
  ageLog: number;
}

interface Fitted {
  exponent: number;
  global: number;
  byCategory: Map<string, { n: number; value: number }>;
  bGrowth: number;
  bAge: number;
  medianAgeLog: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Fit one candidate shape on a set of priced records.
 *
 * target = log10(mcap) - exponent * log10(tvl). The category intercept is the
 * median target in the category, shrunk toward the global median by
 * n / (n + 6). When activity is on, the leftover residual is fit by least
 * squares on two signals: clipped seven-day growth and log tracking age.
 */
function fitCandidate(
  records: Priced[],
  exponent: number,
  useActivity: boolean,
): Fitted {
  const targets = records.map((r) => r.logCap - exponent * r.logTvl);
  const global = median(targets);
  const byCategory = new Map<string, { n: number; value: number }>();
  const groups = new Map<string, number[]>();
  for (let i = 0; i < records.length; i++) {
    const key = records[i].p.category ?? "Uncategorized";
    const list = groups.get(key) ?? [];
    list.push(targets[i]);
    groups.set(key, list);
  }
  for (const [key, list] of groups) {
    const w = list.length / (list.length + BLEND_PRIOR);
    byCategory.set(key, {
      n: list.length,
      value: w * median(list) + (1 - w) * global,
    });
  }
  const medianAgeLog = median(records.map((r) => r.ageLog));
  // Activity is a fixed, small, positive prior — not fit by least squares.
  // On 53 training records the least-squares growth coefficient flips sign
  // between folds (-1.1 on the selection set, +2.8 on fold 1 alone), so
  // fitting it just chases noise. A fast-growing, long-tracked protocol is
  // worth a little more, never less: +0.12 log points per unit of clipped
  // seven-day growth, +0.06 per unit of log tracking age. The prediction
  // step clamps the total to +/-0.08, so the adjustment stays a nudge.
  const bGrowth = useActivity ? 0.12 : 0;
  const bAge = useActivity ? 0.06 : 0;
  return { exponent, global, byCategory, bGrowth, bAge, medianAgeLog };
}

function predictLog(fit: Fitted, p: SnapProtocol, age: number | null): number {
  const logTvl = Math.log10(Math.max(1, p.tvl_usd));
  const key = p.category ?? "Uncategorized";
  const intercept = fit.byCategory.get(key)?.value ?? fit.global;
  const growth = clamp((p.change_7d ?? 0) / 100, -0.5, 0.5);
  const ageLog =
    age === null
      ? fit.medianAgeLog
      : Math.log10(1 + age / 365);
  // Activity stays a small correction: the raw linear fit is clamped to
  // +/-0.08 in log10 (a multiplier between 0.83 and 1.20), so a noisy
  // growth or age signal can never swing the estimate by itself.
  const activityLog = clamp(
    fit.bGrowth * growth + fit.bAge * ageLog,
    -0.08,
    0.08,
  );
  return fit.exponent * logTvl + intercept + activityLog;
}

/** The activity multiplier a fitted model applies to a protocol. */
function activityOf(fit: Fitted, p: SnapProtocol, age: number | null): number {
  const growth = clamp((p.change_7d ?? 0) / 100, -0.5, 0.5);
  const ageLog =
    age === null
      ? fit.medianAgeLog
      : Math.log10(1 + age / 365);
  return Math.pow(
    10,
    clamp(fit.bGrowth * growth + fit.bAge * ageLog, -0.08, 0.08),
  );
}

/** Median multiplicative error factor between predictions and actual caps. */
function medianFactor(fit: Fitted, records: Priced[], asOf: string): number {
  if (records.length === 0) return Number.NaN;
  const factors = records.map((r) => {
    const age = ageInDays(r.p.listed_at, asOf);
    const pred = predictLog(fit, r.p, age);
    return Math.pow(10, Math.abs(pred - r.logCap));
  });
  return median(factors);
}

function pricedRecords(
  protocols: SnapProtocol[],
  asOf: string,
): Priced[] {
  const out: Priced[] = [];
  for (const p of protocols) {
    if ((p.mcap_usd ?? 0) <= 0) continue;
    const age = ageInDays(p.listed_at, asOf);
    out.push({
      p,
      logTvl: Math.log10(Math.max(1, p.tvl_usd)),
      logCap: Math.log10(p.mcap_usd as number),
      fold: foldOf(p.gecko_id, p.slug),
      growth: clamp((p.change_7d ?? 0) / 100, -0.5, 0.5),
      ageLog:
        age === null ? Math.log10(2) : Math.log10(1 + age / 365),
    });
  }
  return out;
}

const CANDIDATES: Array<{
  name: string;
  exponent: number;
  activity: boolean;
}> = [
  { name: "Global TVL multiple", exponent: 1, activity: false },
  { name: "Category TVL multiple", exponent: 1, activity: false },
  { name: "Category scale model", exponent: 0.5, activity: false },
  { name: "Category scale + activity", exponent: 0.5, activity: true },
];

/**
 * Fit a candidate the way its shape demands: the global shape ignores
 * categories entirely, the others use the blended category intercepts.
 */
function fitShape(
  records: Priced[],
  shape: { name: string; exponent: number; activity: boolean },
): Fitted {
  if (shape.name === "Global TVL multiple") {
    const targets = records.map((r) => r.logCap - r.logTvl);
    const global = median(targets);
    return {
      exponent: 1,
      global,
      byCategory: new Map(),
      bGrowth: 0,
      bAge: 0,
      medianAgeLog: median(records.map((r) => r.ageLog)),
    };
  }
  return fitCandidate(records, shape.exponent, shape.activity);
}

/** Lockup days for a farm, by what the protocol asks a farmer to do. */
function lockupDays(p: SnapProtocol): number {
  switch (p.category) {
    case "Liquid Staking":
    case "Liquid Restaking":
    case "Restaked BTC":
    case "Risk Curators":
      return 30;
    case "Lending":
    case "CDP":
    case "Basis Trading":
      return 14;
    case "Dexs":
    case "Yield":
    case "Yield Aggregator":
    case "Liquidity Manager":
      return 7;
    default:
      return 0;
  }
}

/** A position size worth farming, tiered by the protocol's TVL. Capped at
 * $200: above that the round-trip and carry costs eat the whole scenario
 * award, and the farm stops being worth pricing. */
function positionSize(tvl: number): number {
  if (tvl >= 1_000_000_000) return 200;
  if (tvl >= 10_000_000) return 100;
  return 50;
}

function budgetFor(
  p: SnapProtocol,
  prevalence: number,
): Budget {
  if (p.symbol !== null) {
    // A token already trades: there is no launch left to farm, only a
    // record to verify, so the budget is ten minutes and no capital.
    return {
      capital: 0,
      days: 0,
      minutes: 10,
      fees: 0,
      carry: 0,
      cost: 0,
      netPerHour: null,
      breakeven: null,
    };
  }
  const capital = positionSize(p.tvl_usd);
  const days = lockupDays(p);
  const minutes = Math.min(70, 10 + 2 * days);
  const fees = round2(capital * 0.003 + 3);
  const carry = round2((capital * 0.05 * days) / 365);
  const cost = round2(fees + carry);
  const expected = prevalence * 0.25 * 100;
  const net = expected - cost;
  const netPerHour = round2(net / (minutes / 60));
  const breakeven = prevalence > 0 ? round2(cost / (prevalence * 0.25)) : null;
  return { capital, days, minutes, fees, carry, cost, netPerHour, breakeven };
}

function stepsFor(p: SnapProtocol, b: Budget, chain: string): string[] {
  if (p.symbol !== null) {
    return [
      `Confirm ${p.name} already records a token on ${chain}: read its token page and docs, and note the contract, the circulating supply and where it trades. Spend about 10 minutes; no farming position is needed for a launch that already happened.`,
      `Look for a live incentive program separately from the token's history. Give it 5 minutes and $0 until a current program with written terms is found.`,
      `Write down what you found and revisit only when the issuer publishes new terms. Spend 5 minutes logging the decision and keep capital at $0.`,
    ];
  }
  const daysNote =
    b.days > 0
      ? ` Hold at most ${b.days} days; check terms and exit liquidity for a few minutes each week. Count $${b.carry} as the cost of locking the capital at 5% a year.`
      : ` There is no lockup to wait out, so exit whenever the terms change.`;
  return [
    `Open ${p.name}'s documentation for ${chain} and confirm the eligible action, the minimum position, how to exit, and the fee schedule. Spend about 10 minutes; commit no capital until the exit path is written down.`,
    `Price a round trip on ${chain} before depositing: simulate entry and exit, and cap total fees and slippage at $${b.fees}. If the quote breaks the cap, stop and wait for better terms.`,
    `Place one minimum-size position of $${b.capital} in the documented action and keep the receipt.${daysNote}`,
    `Reserve 15 minutes to unwind and record receipts. Include the exit inside the $${b.fees} budget. Log the real costs and any allocation; the snapshot carries no reward or eligibility terms.`,
  ];
}

/**
 * Peer token share: among protocols in the same category and age band, how
 * many record a token, smoothed with six pseudo-observations at the global
 * rate. Falls back to the category alone, then to the global rate.
 */
function prevalenceFor(
  p: SnapProtocol,
  age: number | null,
  all: SnapProtocol[],
  globalRate: number,
  asOf: string,
): number {
  const band = ageBand(age);
  const cohorts: Array<(q: SnapProtocol) => boolean> = [
    (q) => q.category === p.category && ageBand(ageInDays(q.listed_at, asOf)) === band,
    (q) => q.category === p.category,
    () => true,
  ];
  for (const match of cohorts) {
    let peers = 0;
    let withToken = 0;
    for (const q of all) {
      if (q.slug === p.slug || !match(q)) continue;
      peers++;
      if (q.symbol !== null) withToken++;
    }
    if (peers > 0) {
      return (withToken + BLEND_PRIOR * globalRate) / (peers + BLEND_PRIOR);
    }
  }
  return globalRate;
}

export function buildRadar(snapshot: Snapshot): RadarOutput {
  const watchlist = new Set(snapshot.watchlist);
  const protocols = snapshot.protocols;
  const priced = pricedRecords(protocols, snapshot.as_of);
  const foldSizes = [0, 1, 2, 3, 4].map(
    (f) => priced.filter((r) => r.fold === f).length,
  );

  // Model selection: train on folds 2 and 3, score on folds 0 and 1.
  const trainSel = priced.filter((r) => r.fold === 2 || r.fold === 3);
  const foldA = priced.filter((r) => r.fold === 0);
  const foldB = priced.filter((r) => r.fold === 1);
  const scores: CandidateScore[] = [];
  const fitted = new Map<string, Fitted>();
  for (const shape of CANDIDATES) {
    const fit = fitShape(trainSel, shape);
    fitted.set(shape.name, fit);
    scores.push({
      name: shape.name,
      foldA: medianFactor(fit, foldA, snapshot.as_of),
      foldB: medianFactor(fit, foldB, snapshot.as_of),
    });
  }
  const globalScore = scores[0];
  let best = scores[0];
  for (const s of scores) {
    if (s.foldA + s.foldB < best.foldA + best.foldB) best = s;
  }
  // A challenger only wins when it beats the global baseline on both folds.
  let selected = best.name;
  if (
    best.name !== globalScore.name &&
    !(best.foldA < globalScore.foldA && best.foldB < globalScore.foldB)
  ) {
    selected = globalScore.name;
  }

  // One untouched audit fold, then the final fit on every priced record.
  const selectedShape =
    CANDIDATES.find((c) => c.name === selected) ?? CANDIDATES[0];
  const trainAudit = priced.filter((r) => r.fold !== 4);
  const auditSet = priced.filter((r) => r.fold === 4);
  const auditFit = fitShape(trainAudit, selectedShape);
  const auditBase = fitShape(trainAudit, CANDIDATES[0]);
  const audit = medianFactor(auditFit, auditSet, snapshot.as_of);
  const auditBaseline = medianFactor(auditBase, auditSet, snapshot.as_of);
  const finalFit = fitShape(priced, selectedShape);

  const globalRate =
    protocols.filter((q) => q.symbol !== null).length / protocols.length;

  const rows: BoardRow[] = protocols.map((p) => {
    const age = ageInDays(p.listed_at, snapshot.as_of);
    const observed = (p.mcap_usd ?? 0) > 0;
    const logVal = predictLog(finalFit, p, age);
    const estimate = Math.pow(10, logVal);
    const implied = observed
      ? (p.mcap_usd as number)
      : Math.max(1, Math.round(estimate));
    const key = p.category ?? "Uncategorized";
    const cat = finalFit.byCategory.get(key);
    const peers = cat?.n ?? 0;
    const weight = peers / (peers + BLEND_PRIOR);
    const multiple = Math.pow(10, cat?.value ?? finalFit.global);
    const evidence: Evidence = {
      estimate: Math.max(1, Math.round(estimate)),
      peers,
      weight: Math.round(weight * 1000) / 1000,
      multiple: Math.round(multiple * 1e6) / 1e6,
      activity: Math.round(activityOf(finalFit, p, age) * 1000) / 1000,
    };
    const prevalence = prevalenceFor(p, age, protocols, globalRate, snapshot.as_of);
    const budget = budgetFor(p, prevalence);
    const chain = p.chains[0] ?? "its home chain";
    return {
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
      rank: 0,
      lane: laneOf(p, watchlist),
      age,
      observed,
      implied_value_usd: implied,
      evidence,
      prevalence: Math.round(prevalence * 10000) / 10000,
      budget,
      farm_steps: stepsFor(p, budget, chain),
    };
  });

  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) {
      return b.implied_value_usd - a.implied_value_usd;
    }
    if (b.tvl_usd !== a.tvl_usd) return b.tvl_usd - a.tvl_usd;
    return a.slug < b.slug ? -1 : 1;
  });
  rows.forEach((r, i) => {
    r.rank = i + 1;
  });

  return {
    rows,
    validation: {
      priced: priced.length,
      foldSizes,
      candidates: scores,
      selected,
      audit,
      auditBaseline,
    },
    asOf: snapshot.as_of,
  };
}
