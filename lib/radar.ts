/** One protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SnapshotError";
  }
}

const DAY_MS = 86_400_000;

/** The median of a sorted-or-not list of numbers. */
function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** The categories the house rule treats as a wrapped, staked or bridged product of a token that trades. */
const WRAPPED_CATEGORIES = new Set([
  "Bridge",
  "Canonical Bridge",
  "Liquid Staking",
  "Liquid Restaking",
  "Restaked BTC",
  "CEX",
]);

/** A whole word, in any case, that marks a wrapped or staked product. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** An exchange name at the start of a protocol's name. */
const EXCHANGE_PREFIX =
  /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

/** Whether a protocol is one the board may rank: pre-token, and not a wrapped, staked or bridged
 *  product of a token that already trades, nor an exchange, nor a versioned pool. WBTC is Bitcoin
 *  on Ethereum and Binance staked ETH is ETH in Binance's staking product: neither is a protocol
 *  still waiting on a launch of its own. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && WRAPPED_CATEGORIES.has(p.category)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  if (VERSIONED.test(p.name)) return false;
  return true;
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError("snapshot.json is not JSON");
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new SnapshotError("snapshot.json is not a JSON object");
  }
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) {
    throw new SnapshotError("snapshot.json has no as_of date");
  }
  if (typeof o.source !== "string")
    throw new SnapshotError("snapshot.json has no source");
  if (
    typeof o.floor_usd !== "number" ||
    !Number.isSafeInteger(o.floor_usd) ||
    o.floor_usd <= 0
  ) {
    throw new SnapshotError("snapshot.json has no floor_usd");
  }
  if (!Array.isArray(o.protocols))
    throw new SnapshotError("snapshot.json has no protocols array");
  if (
    !Array.isArray(o.watchlist) ||
    o.watchlist.some((s) => typeof s !== "string")
  ) {
    throw new SnapshotError("snapshot.json has no watchlist of slugs");
  }
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== "object" || v === null || Array.isArray(v)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    }
    const p = v as Record<string, unknown>;
    if (
      typeof p.slug !== "string" ||
      typeof p.name !== "string" ||
      typeof p.tvl_usd !== "number" ||
      !Number.isFinite(p.tvl_usd)
    ) {
      throw new SnapshotError(
        `snapshot.json's protocol ${i} lacks a slug, a name or a TVL`,
      );
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === "string" ? p.category : null,
      chains: Array.isArray(p.chains)
        ? p.chains.filter((c): c is string => typeof c === "string")
        : [],
      tvl_usd: p.tvl_usd,
      change_7d:
        typeof p.change_7d === "number" && Number.isFinite(p.change_7d)
          ? p.change_7d
          : null,
      mcap_usd:
        typeof p.mcap_usd === "number" && Number.isFinite(p.mcap_usd)
          ? p.mcap_usd
          : null,
      listed_at: typeof p.listed_at === "string" ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === "string" ? p.gecko_id : null,
      symbol: typeof p.symbol === "string" ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared value, farm steps. */
export function boardIssue(
  board: BoardRow[],
  snapshot: Snapshot,
): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) {
    return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? "" : "s"}: ${missing.slice(0, 5).join(", ")}`;
  }
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++)
    if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `row ${i + 1} outranks row ${i} on implied value`;
    }
  }
  if (
    board.length >= 2 &&
    board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd
  ) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12)
      return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600)
        return `${r.slug} has a farm step of ${t.length} characters`;
    }
    if (
      !Number.isSafeInteger(r.implied_value_usd) ||
      r.implied_value_usd <= 0
    ) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
  }
  return null;
}

type Protocol = SnapshotProtocol;
const clamp = (n: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, n));
const usd = (a: number) => Math.round(a * 100) / 100;
const candidates = [
  { name: "Global TVL multiple", exponent: 1, category: false, signals: false },
  {
    name: "Category TVL multiple",
    exponent: 1,
    category: true,
    signals: false,
  },
  {
    name: "Category scale model",
    exponent: 0.5,
    category: true,
    signals: false,
  },
  {
    name: "Category scale + activity",
    exponent: 0.5,
    category: true,
    signals: true,
  },
];
type Spec = (typeof candidates)[number];

function activity(p: Protocol, date: string) {
  const growth = clamp(p.change_7d ?? 0, -50, 100);
  const age = ageDays(date, p.listed_at);
  return (
    (1 + growth / 400) *
    (age === null ? 1 : 0.85 + 0.3 * Math.min(age / 1095, 1))
  );
}

function fit(peers: Protocol[], spec: Spec, date: string) {
  if (!peers.length)
    throw new Error("At least one positive observed market cap is required.");
  const scale = (p: Protocol) =>
    Math.pow(p.tvl_usd / 1e6, spec.exponent) *
    (spec.signals ? activity(p, date) : 1);
  const residual = (p: Protocol) => Math.log(p.mcap_usd! / scale(p));
  const base = median(peers.map(residual));
  return (p: Protocol) => {
    const group = peers.filter((q) => q.category === p.category);
    const weight = spec.category ? group.length / (group.length + 6) : 0;
    const intercept = weight
      ? base + weight * (median(group.map(residual)) - base)
      : base;
    return {
      value: Math.max(1, Math.round(Math.exp(intercept) * scale(p))),
      peers: group.length,
      weight,
      coefficient: Math.exp(intercept),
      activity: spec.signals ? activity(p, date) : 1,
    };
  };
}

// Hash token identities together so listings sharing a recorded token stay on one side.
import { createHash } from "node:crypto";
function fold(p: Protocol) {
  return (
    createHash("sha256")
      .update((p.gecko_id || p.symbol || p.slug).toLowerCase())
      .digest()
      .readUInt32BE(0) % 5
  );
}
function validate(peers: Protocol[], date: string) {
  const trials = candidates.map((spec) => {
    const scores = [0, 1].map((i) => {
      const train = peers.filter((p) => fold(p) !== i && fold(p) !== 4);
      const test = peers.filter((p) => fold(p) === i);
      if (!train.length || !test.length) return null;
      const predict = fit(train, spec, date);
      return median(
        test.map((p) => Math.abs(Math.log(predict(p).value / p.mcap_usd!))),
      );
    });
    return { spec, scores };
  });
  const baseline = trials[0].scores;
  const eligible = trials
    .slice(1)
    .filter((t) =>
      t.scores.every(
        (v, i) => v !== null && baseline[i] !== null && v < baseline[i]!,
      ),
    );
  eligible.sort(
    (a, b) => a.scores[0]! + a.scores[1]! - (b.scores[0]! + b.scores[1]!),
  );
  const selected = eligible[0]?.spec ?? candidates[0];
  const train = peers.filter((p) => fold(p) !== 4);
  const audit = peers.filter((p) => fold(p) === 4);
  const auditError = (spec: Spec) => {
    if (!audit.length || !train.length) return null;
    const predict = fit(train, spec, date);
    return Math.exp(
      median(
        audit.map((p) => Math.abs(Math.log(predict(p).value / p.mcap_usd!))),
      ),
    );
  };
  return {
    selected,
    trials,
    foldSizes: [0, 1, 4].map((i) => peers.filter((p) => fold(p) === i).length),
    auditFactor: auditError(selected),
    baselineAudit: auditError(candidates[0]),
    sample: peers.length,
  };
}

function screen(p: Protocol) {
  const cat = p.category ?? "";
  if (/curator|allocator|vault|yield/i.test(cat))
    return "identify the underlying vault, manager, withdrawal queue and any wallet restrictions";
  if (/lend|CDP/i.test(cat))
    return "inspect the supply-only market, available exit liquidity and collateral settings";
  if (/dex|liquidity/i.test(cat))
    return "quote both legs of the deepest pool and compare round-trip slippage with the budget";
  if (/bridg|chain/i.test(cat))
    return "verify supported routes, exit delay and destination gas before quoting a round trip";
  if (/derivative|option|basis/i.test(cat))
    return "inspect margin, funding and liquidation terms before considering exposure";
  if (/RWA|CEX/i.test(cat))
    return "verify jurisdiction, account eligibility, minimum size and redemption terms";
  return "identify a documented user action, minimum position, withdrawal route and fee schedule";
}

function trialAction(category: string | null) {
  const c = category ?? "";
  if (/curator|allocator|vault|yield/i.test(c))
    return "make one minimum-size deposit into the documented vault and save its share receipt";
  if (/lend|CDP/i.test(c))
    return "supply the documented asset once and record the withdrawal quote, leaving borrowing disabled";
  if (/dex|liquidity/i.test(c))
    return "execute one qualifying small swap within the simulated slippage cap and record the fill";
  if (/bridge/i.test(c))
    return "test the documented transfer route once and reconcile the amount received";
  if (/RWA|CEX/i.test(c))
    return "verify account approval and simulate the minimum subscription and redemption before funding";
  return "record one documented qualifying action and its receipt, skipping the trial if no action is specified";
}

function economics(
  p: Protocol,
  lane: string,
  age: number | null,
  prevalence: number,
) {
  const active = lane === "Watchlist" || lane === "Discovery";
  const chain = p.chains[0] || "the documented chain";
  const capital = active ? (p.tvl_usd >= 1e8 ? 100 : 50) : 0;
  const days = active ? (age === null || age < 365 ? 60 : 30) : 0;
  const minutes = active ? 35 + 5 * Math.ceil(days / 7) : 10;
  const fees = active ? (chain === "Ethereum" ? 12 : 3) : 0;
  const carry = usd((capital * 0.05 * days) / 365);
  const cost = usd(fees + carry);
  const chance = active ? prevalence * 0.25 : 0;
  const steps = active
    ? [
        `Read ${p.name}'s own eligibility terms on ${chain}; ${screen(p)}. Budget 10 minutes and $0. Without a documented path, stop here.`,
        `Simulate entry and exit on ${chain}. Cap principal at $${capital}; allow $${fees} total for fees plus slippage. If the quote exceeds that cap, skip. Budget 10 minutes.`,
        `Only if terms and exit checks pass, ${trialAction(p.category)}. Hold at most ${days} days; inspect terms and exit liquidity for 5 minutes weekly. Assumed capital cost $${carry} at 5% annual.`,
        `Reserve 15 minutes to unwind and record receipts. Include exit in the $${fees} budget. Record actual costs and any allocation; the snapshot supplies no award or eligibility terms.`,
      ]
    : [
        `Check ${p.name}'s record and primary documentation on ${chain}; ${screen(p)}. Spend 5 minutes, $0 capital.`,
        lane === "Recorded token"
          ? "Check published ongoing incentive terms separately from any historical launch. Allocate 3 minutes and $0 until a current program is verified."
          : "Check for a parent, wrapper, exchange or versioned pool. Allocate 3 minutes and $0; a missing token field does not establish an independent launch.",
        "Record the evidence and revisit only when the issuer publishes new terms. Budget 2 minutes to log the decision and keep capital deployed at $0.",
      ];
  return {
    capital,
    days,
    minutes,
    fees,
    carry,
    cost,
    default_net_per_hour: active
      ? usd((100 * chance - cost) / (minutes / 60))
      : null,
    steps,
  };
}
export function buildRadar(s: Snapshot) {
  const peers = s.protocols.filter(
    (p) => (p.mcap_usd ?? 0) > 0 && p.tvl_usd > 0,
  );
  const validation = validate(peers, s.as_of);
  const predict = fit(peers, validation.selected, s.as_of);
  const watch = new Set(s.watchlist);
  const rows = s.protocols
    .map((p) => {
      const age = ageDays(s.as_of, p.listed_at);
      const lane = watch.has(p.slug)
        ? "Watchlist"
        : !isPreToken(p)
          ? "Recorded token"
          : isRankable(p)
            ? "Discovery"
            : "Structural review";
      const model = predict(p);
      const bucket = (days: number | null) =>
        days === null ? -1 : days < 365 ? 0 : days < 1095 ? 1 : 2;
      const others = s.protocols.filter((q) => q.slug !== p.slug);
      const group = others.filter(
        (q) =>
          q.category === p.category &&
          bucket(ageDays(s.as_of, q.listed_at)) === bucket(age),
      );
      const recorded = group.filter((q) => !isPreToken(q)).length;
      const prior =
        (1 + others.filter((q) => !isPreToken(q)).length) / (others.length + 2);
      const prevalence = (recorded + 6 * prior) / (group.length + 6);
      const { steps, ...budget } = economics(p, lane, age, prevalence);
      const observed = (p.mcap_usd ?? 0) > 0;
      return {
        ...p,
        rank: 0,
        lane,
        age,
        observed,
        implied_value_usd: observed ? p.mcap_usd! : model.value,
        model,
        group: group.length,
        recorded,
        prevalence,
        budget,
        farm_steps: steps,
      };
    })
    .sort(
      (a, b) =>
        b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1),
    );
  rows.forEach((r, i) => (r.rank = i + 1));
  if (new Set(rows.map((r) => r.slug)).size !== s.protocols.length)
    throw new Error("Duplicate snapshot slug.");
  return {
    board: rows,
    radar: { rows, validation, as_of: s.as_of, watchlist_size: watch.size },
  };
}
type BoardRow = ReturnType<typeof buildRadar>["board"][number];
export function dataScript(radar: ReturnType<typeof buildRadar>["radar"]) {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
