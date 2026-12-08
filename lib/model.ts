// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and adds
// pre-token protocols below the floor as early rows. A protocol is pre-token when its record carries
// no market cap, no CoinGecko id and no symbol; the protocols that already trade are kept apart and
// shown with the market's own figures, never mixed into the ranked board.
//
// The value model is learned from the snapshot itself, never from a list of names:
//
//   1. Every protocol that trades carries a market cap and a TVL, so its realised multiple is
//      mcap / tvl. The model takes the median of those multiples for each category, shrunk toward
//      the whole snapshot's median where a category holds few protocols, and clamps it to a sane band.
//      That is the price the market has already paid per dollar of TVL in that business.
//   2. A pre-token protocol's implied value is its TVL times its category's learned multiple, adjusted
//      by three figures the snapshot carries for it: its seven-day TVL change (momentum), how long
//      DefiLlama has tracked it with no token (maturity), and how many chains it runs on (breadth).
//
// Every row carries the arithmetic behind its number, so the dashboard can show the waterfall and the
// page can recompute the same value from the same figures.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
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

/** The model's constants. The category multiples are measured from the snapshot, not fixed here. */
export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  breadth_weight: number;
  breadth_max_chains: number;
  min_category_sample: number;
  ratio_floor: number;
  ratio_ceiling: number;
  unknown_age_days: number;
  shrink_prior: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.3,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.9,
  maturity_range: 0.2,
  maturity_days: 1825,
  breadth_weight: 0.025,
  breadth_max_chains: 4,
  min_category_sample: 6,
  ratio_floor: 0.08,
  ratio_ceiling: 3,
  unknown_age_days: 540,
  shrink_prior: 6,
};

export const MODEL_VERSION = 'radar-2: learned multiples';

/** How many pre-token protocols below the watchlist floor the early radar carries, by TVL. */
export const EARLY_ROWS = 260;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 60;

/** A learned category multiple: the market's realised mcap / tvl, and how many protocols stand behind it. */
export interface CategoryRatio {
  category: string;
  multiple: number;
  sample: number;
  measured: boolean;
  /** The category's own interquartile multiples: the band the claimed multiple sits inside. */
  low: number;
  high: number;
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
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
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  /** The value at the category's 25th and 75th percentile multiples: an honest band, not a promise. */
  value_low_usd: number;
  value_high_usd: number;
  model: {
    category_multiple: number;
    category_multiple_low: number;
    category_multiple_high: number;
    category_sample: number;
    measured: boolean;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
  plan: FarmStep[];
  /** What the plan costs to run, in one place: capital, gas, the hold window and the exit target. */
  plan_summary: PlanSummary;
}

/** The plan's numbers, so a reader can size the position without adding anything up. */
export const FARM = { float_pct: 0.12, airdrop_share: 0.35 };
export interface PlanSummary {
  capital_usd: number;
  /** What the position claims if the token lists: its pool share of the airdrop slice. */
  allocation_usd: number;
  gas_usd: number;
  hold_days: number;
  weekly_minutes: number;
  /** The value the plan exits at: a third of the band's low end, below any optimistic read. */
  exit_target_usd: number;
  /** The value the band says the token would be worth at its category's median multiple. */
  band_low_usd: number;
  band_high_usd: number;
}

/** The dashboard's compact view of one row. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  value_low_usd: number;
  value_high_usd: number;
  category_multiple: number;
  category_multiple_low: number;
  category_multiple_high: number;
  /** How many trading protocols the category's multiple was measured from. */
  category_sample: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  plan: FarmStep[];
  plan_summary: PlanSummary;
  /** Filled by lib/signals.ts: the model's odds, the redrawn rank interval and the farm verdict. */
  odds?: number;
  rank_p10?: number;
  rank_p50?: number;
  rank_p90?: number;
  verdict?: string;
  verdict_why?: string;
  moic?: number;
  /** Odds of a listing at which the position repays its gas and carry; 99 means it never does. */
  breakeven?: number;
  /** Traded protocols nearest in TVL inside this category: the comparables the sheet shows. */
  peers?: Array<{ slug: string; name: string; tvl_usd: number; multiple: number }>;
  /** Percentile of this protocol's read multiple among its category's realised ones. */
  pctl?: number;
  pctl_n?: number;
}

/** A live-token protocol: it already trades, so the board shows the market's own value beside its TVL. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  multiple: number | null;
}

/** Everything the dashboard needs: the board, the live set, the learned multiples and the model. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  global_multiple: number;
  global_sample: number;
  categories: CategoryRatio[];
  watchlist: string[];
  rows: RadarRow[];
  live: LiveRow[];
  /** Protocols DefiLlama lists with a token but no market cap: the board cannot price them, and says so. */
  unpriced: UnpricedRow[];
  /** The held-out numbers the page quotes, straight from the shipped model. */
  model_eval?: {
    cv_auc_mean: number; cv_auc_sd: number; brier: number; base_rate: number;
    folds: number; bootstrap: number;
    positives: number; protocols: number;
    fold_auc?: number[];
    /** Held-out AUC lost when each odds term is removed, so the reader can see what each one buys. */
    terms?: { f: string; d: number }[];
    cal?: { p: number; o: number; n: number }[];
  } | null;
}

/** A protocol whose token is listed but has no market cap in the snapshot. */
export interface UnpricedRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  symbol: string | null;
  listed_at: string | null;
  change_7d: number | null;
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A quantile of a sorted copy: the band a category's realised multiples actually spread over. */
function quantile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol trades and carries both figures a multiple needs. */
function isPriced(p: SnapshotProtocol): boolean {
  return p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0;
}

/** The realised mcap / tvl of a protocol that trades, or null. */
function realisedMultiple(p: SnapshotProtocol): number | null {
  if (!isPriced(p)) return null;
  return p.mcap_usd! / p.tvl_usd;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** The exchanges whose products are never a launch of their own. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

/** Whether a protocol is one the board may rank: pre-token, not an exchange product, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category === 'CEX' || p.category === 'Bridge' || p.category === 'Canonical Bridge') return false;
  if (VERSIONED.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return false;
  return true;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/**
 * The multiples the market already pays per dollar of TVL, learned from every protocol in the
 * snapshot that trades: the median by category, shrunk toward the snapshot-wide median where the
 * category holds fewer than `min_category_sample` protocols, then clamped.
 */
export function learnMultiples(
  snapshot: Snapshot,
  model: ModelConstants = MODEL,
): { global: number; globalSample: number; byCategory: Map<string, CategoryRatio> } {
  const measured = snapshot.protocols
    .map((p) => ({ p, r: realisedMultiple(p) }))
    .filter((x): x is { p: SnapshotProtocol; r: number } => x.r !== null && Number.isFinite(x.r) && x.r > 0);

  const globalRaw = measured.length > 0 ? median(measured.map((x) => x.r)) : 0.4;
  const global = clamp(globalRaw, model.ratio_floor, model.ratio_ceiling);

  const groups = new Map<string, number[]>();
  for (const { p, r } of measured) {
    const key = p.category ?? 'Uncategorised';
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [r]);
    else list.push(r);
  }

  const byCategory = new Map<string, CategoryRatio>();
  for (const [category, ratios] of groups) {
    const own = median(ratios);
    const measuredEnough = ratios.length >= model.min_category_sample;
    // Shrinkage: a category with few protocols moves only part of the way from the snapshot median
    // to its own median, so one outlier protocol cannot set a category's price.
    const prior = model.shrink_prior;
    const blended = (own * ratios.length + global * prior) / (ratios.length + prior);
    const multiple = clamp(measuredEnough ? own : blended, model.ratio_floor, model.ratio_ceiling);
    // The band is the category's own quartiles and nothing else: widening it to hold the claimed
    // multiple would draw a downside that the data does not support. When a row's multiple lands
    // below its category's 25th percentile, the page says so instead of hiding the gap.
    const low = clamp(quantile(ratios, 0.25), model.ratio_floor, model.ratio_ceiling);
    const high = clamp(quantile(ratios, 0.75), model.ratio_floor, model.ratio_ceiling);
    byCategory.set(category, {
      category,
      multiple: round4(multiple),
      sample: ratios.length,
      measured: measuredEnough,
      low: round4(low),
      high: round4(high),
    });
  }

  return { global: round4(global), globalSample: measured.length, byCategory };
}

/** The multiple a protocol's category earns: its own learned one, else the snapshot-wide median. */
export function multipleFor(
  p: SnapshotProtocol,
  learned: { global: number; byCategory: Map<string, CategoryRatio> },
): CategoryRatio {
  const key = p.category ?? 'Uncategorised';
  const found = learned.byCategory.get(key);
  if (found !== undefined) return found;
  return { category: key, multiple: learned.global, sample: 0, measured: false, low: learned.global, high: learned.global };
}

/** The three adjustments and the implied value one protocol gets under `model`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  learned: { global: number; byCategory: Map<string, CategoryRatio> },
): { implied: number; impliedLow: number; impliedHigh: number; ratio: CategoryRatio; growthPct: number; growthMult: number; maturityMult: number; breadthMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const ratio = multipleFor(protocol, learned);

  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = clamp(rawGrowth, model.growth_floor, model.growth_cap);
  const growthMult = clamp(1 + (growthPct / 100) * model.growth_weight, 0.5, 2);

  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult =
    model.maturity_floor + (clamp(ageForModel, 0, model.maturity_days) / model.maturity_days) * model.maturity_range;

  const extraChains = clamp(protocol.chains.length - 1, 0, model.breadth_max_chains);
  const breadthMult = 1 + extraChains * model.breadth_weight;

  const at = (multiple: number): number =>
    Math.max(1, Math.round(protocol.tvl_usd * multiple * growthMult * maturityMult * breadthMult));
  const implied = at(ratio.multiple);
  // The band: the same arithmetic at the category's quartile multiples, so a reader sees how much of
  // the claim rests on which protocols the category happens to hold. It is not stretched to contain
  // the point estimate: a row priced under its category's 25th percentile keeps that fact visible.
  // A category with fewer than four trading protocols has no quartiles to speak of, so the band
  // collapses onto the point estimate and the page says why, instead of drawing a spread that one
  // observation cannot support.
  const impliedLow = ratio.sample >= 4 ? at(ratio.low) : implied;
  const impliedHigh = ratio.sample >= 4 ? at(ratio.high) : implied;
  return { implied, impliedLow, impliedHigh, ratio, growthPct, growthMult, maturityMult, breadthMult, age };
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const learned = learnMultiples(snapshot, model);
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: pre-token protocols below the watchlist floor, by TVL, capped.
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => ({ p, ...impliedValue(p, snapshot.as_of, model, learned) }));
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => {
    const steps = farmSteps(s.p, s.age, s.impliedLow, s.impliedHigh);
    return ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    value_low_usd: s.impliedLow,
    value_high_usd: s.impliedHigh,
    model: {
      category_multiple: s.ratio.multiple,
      category_multiple_low: s.ratio.low,
      category_multiple_high: s.ratio.high,
      category_sample: s.ratio.sample,
      measured: s.ratio.measured,
      growth_pct: round4(s.growthPct),
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      breadth_multiplier: round4(s.breadthMult),
      age_days: s.age,
    },
    farm_steps: steps.map(stepText),
    plan: steps,
    plan_summary: planSummary(s.p, s.age, s.impliedLow, s.impliedHigh),
  });
  });
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 2500;
  if (p.tvl_usd >= 1_000_000_000) return 1500;
  if (p.tvl_usd >= 100_000_000) return 1000;
  return 750;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The one action a farmer takes in the protocol, in words that follow its category. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time, derived from the
 * protocol's own record (category, chains, TVL, age) and never from a hand-written list of names.
 */
/** The plan's numbers from the protocol and its value band: what it costs and where it exits. */
export function planSummary(p: SnapshotProtocol, age: number | null, low: number, high: number): PlanSummary {
  const capital = capitalFor(p);
  const gas = capital >= 1500 ? 14 : capital >= 1000 ? 12 : 8;
  return {
    capital_usd: capital,
    gas_usd: gas,
    hold_days: holdDaysFor(age),
    weekly_minutes: 10,
    allocation_usd: Math.round((capital / (p.tvl_usd + capital)) * (FARM.float_pct * FARM.airdrop_share) * low * 100) / 100,
    exit_target_usd: Math.max(1, Math.round(low / 3)),
    band_low_usd: low,
    band_high_usd: high,
  };
}

/** `usd` in whole dollars with thousands separators, for prose inside a plan step. */
function usdWords(usd: number): string {
  return `$${Math.round(usd).toLocaleString('en-US')}`;
}

/** The weekly action and the claim path a category implies, so no two categories read the same plan. */
function cadenceFor(p: SnapshotProtocol): { weekly: string; claim: string } {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return {
      weekly: 'Borrow a small amount against the deposit and repay it inside the same week, so the position shows a supply and a borrow rather than a parked balance.',
      claim: "the market's own rewards page",
    };
  }
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) {
    return {
      weekly: 'Rebalance the range or shift the position once a week, so the liquidity is not counted as passive.',
      claim: "the pool's gauge or farm tab",
    };
  }
  if (c.includes('staking') || c.includes('restak')) {
    return {
      weekly: 'Restake the receipt once a week with a second operator, so the delegation is not a single set-and-forget stake.',
      claim: "the operator's own dashboard",
    };
  }
  if (c.includes('curator') || c.includes('allocator')) {
    return {
      weekly: "Check the vault's reported allocation once a week and move the position if its strategy drifts from the one you underwrote.",
      claim: "the curator's own performance page",
    };
  }
  if (c.includes('chain') || c.includes('rollup') || c.includes('l2')) {
    return {
      weekly: "Bridge a small amount in and out once a week and use one native application, so the address counts as an active user rather than a bridged balance.",
      claim: "the network's own bridge or points campaign page",
    };
  }
  if (c.includes('perpetual') || c.includes('derivative')) {
    return {
      weekly: 'Close and reopen the hedge once a week, so both the margin and the trading side register as activity.',
      claim: "the exchange's trading rewards tab",
    };
  }
  if (c.includes('stable')) {
    return {
      weekly: "Move the stablecoin between the protocol's own pools once a week rather than leaving it in one place.",
      claim: "the issuer's own points programme",
    };
  }
  return {
    weekly: 'Take one qualifying action a week in the protocol itself, such as a deposit, a repayment or a vote on a live proposal.',
    claim: "the protocol's own app or points page",
  };
}

export function farmSteps(p: SnapshotProtocol, age: number | null, low: number, high: number): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const action = actionFor(p, capital, chain);
  const gas = capital >= 1500 ? 14 : capital >= 1000 ? 12 : 8;
  const cadence = cadenceFor(p);
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital and about $${gas} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: cadence.weekly,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, check ${cadence.claim} and claim only from the address it publishes.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
    {
      text: `Set the exit before you deposit: ` +
        (low === high
          ? `the model has one reading for this protocol, ${usdWords(low)}`
          : `the model's band runs from ${usdWords(low)} to ${usdWords(high)}`) +
        `, so plan to sell a third of any allocation at ${usdWords(low / 3)} of fully diluted value and keep the rest for ${hold} days past the claim.`,
      cost: 'no cost to decide it now, and it is the only step that decides whether the farm pays',
      time: '10 minutes once, then it runs itself',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => {
      const multiple = realisedMultiple(p);
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
        chains: p.chains,
        tvl_usd: p.tvl_usd,
        mcap_usd: p.mcap_usd,
        change_7d: p.change_7d,
        multiple: multiple === null ? null : round4(multiple),
      };
    });
}

/** A board row's compact form for data.js. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    value_low_usd: row.value_low_usd,
    value_high_usd: row.value_high_usd,
    category_multiple: row.model.category_multiple,
    category_multiple_low: row.model.category_multiple_low,
    category_multiple_high: row.model.category_multiple_high,
    category_sample: row.model.category_sample,
    plan: row.plan,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
    plan_summary: row.plan_summary,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  // A token DefiLlama lists without a market cap is neither pre-token nor priced: naming these
  // separately is the honest answer, and it keeps them out of a ranking they cannot support.
  const unpriced: UnpricedRow[] = snapshot.protocols
    .filter((p) => p.gecko_id !== null && (p.mcap_usd === null || p.mcap_usd <= 0))
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      symbol: p.symbol,
      listed_at: p.listed_at,
      change_7d: p.change_7d,
    }));
  const learned = learnMultiples(snapshot, model);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const categories = [...learned.byCategory.values()].sort((a, b) => b.sample - a.sample || b.multiple - a.multiple);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    global_multiple: learned.global,
    global_sample: learned.globalSample,
    categories,
    watchlist: snapshot.watchlist,
    rows: board.map(radarRow),
    live,
    unpriced,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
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

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
