// The board's evidence layer. Three numbers per row come from here rather than from the page's own
// arithmetic: the probability the protocol ever lists a token, the interval its rank would occupy if
// its category's multiple were redrawn, and the verdict a position in it earns. The statistics live in
// dashboard/model.js, which ships beside the page, so a reader can check the code that produced the
// numbers they are looking at.
//
// Nothing here is fitted at render time: main.ts runs this once, and the page only formats the result.

import {
  fitLaunchOdds,
  mulberry32,
  predictOdds,
} from '../dashboard/model.js';
import { FARM, isPreToken } from './model.ts';
import type { RadarData, RadarRow, Snapshot } from './model.ts';

/** How many category multiples to redraw when asking how far a rank could move. */
const RANK_DRAWS = 200;
const RANK_SEED = 20261114;

/** What a position is assumed to be: the page states every one of these, so none is hidden policy. */
export const POSITION = {
  float_pct: FARM.float_pct,
  /** The share of the float a farm of this size can realistically claim, before dilution. */
  airdrop_share: FARM.airdrop_share,
  /** Cost of the capital while it is locked, annualised. */
  capital_cost_apr: 0.05,
  /** Break-even odds below which the entry repays its own gas and carry. */
  farm_bar: 0.1,
  watch_bar: 0.5,
};

export interface Signals {
  model_eval: {
    cv_auc_mean: number;
    cv_auc_sd: number;
    brier: number;
    base_rate: number;
    r2: number;
    rmse: number;
    r2_raw: number;
    folds: number;
    bootstrap: number;
    size_n: number;
    positives: number;
    protocols: number;
    /** The held-out AUC of each fold, in fold order: the evidence behind the mean. */
    fold_auc: number[];
  } | null;
  bySlug: Map<string, {
    odds: number;
    rank_p10: number;
    rank_p50: number;
    rank_p90: number;
    verdict: string;
    verdict_why: string;
    moic: number;
    breakeven: number;
    /** The protocols that already trade closest to this one, by TVL, in the same category. */
    peers: Array<{ slug: string; name: string; tvl_usd: number; multiple: number }>;
    /** Where this protocol's read multiple sits among its category's realised ones, 0-100. */
    pctl: number;
    pctl_n: number;
  }>;
}

/** A quantile of an unsorted list, interpolated the way the model's own quantile does. */
function quantile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? s[lo]! : s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/**
 * One verdict per row, from the position's own arithmetic. A deposit of `capital` into a pool holding
 * `tvl` earns `capital / (tvl + capital)` of the tokens distributed, so the expected allocation is that
 * share times the float times the value if it lists; the position only earns anything if the token
 * lists, so the odds multiply it. Gas and the cost of locked capital are subtracted, and the verdict
 * compares what is left with the capital at risk.
 */
export function verdictFor(row: RadarRow, odds: number): { verdict: string; why: string; net: number; moic: number; breakeven: number; min_ticket: number } {
  const capital = Math.max(row.plan_summary?.capital_usd ?? 150, 1);
  const gas = Math.max(row.plan_summary?.gas_usd ?? 8, 0);
  const holdDays = Math.max(row.plan_summary?.hold_days ?? 30, 1);
  const value = Math.max(row.implied_value_usd, 1);
  const tvl = Math.max(row.tvl_usd, 1);

  const share = capital / (tvl + capital);
  const allocation = share * (POSITION.float_pct * POSITION.airdrop_share) * value;
  const carry = capital * POSITION.capital_cost_apr * (holdDays / 365);
  // Conditional on the token listing: the allocation is what the position is paid, gas and carry are
  // what it costs. The odds are reported beside this rather than folded in, because folding a 3% chance
  // into the bar turns every row into the same verdict and hides the one number that differs.
  const net = allocation - gas - carry;
  const moic = net / capital;
  const expected = allocation * odds;

  // The number that decides the entry is the odds of a listing the position would need to break even:
  // it compares a cost the reader can check against an odds the model publishes, and it is a real
  // percentage rather than a pass/fail nobody can audit.
  const breakeven = (gas + carry) / Math.max(allocation, 1e-9);
  let verdict = 'skip';
  if (breakeven <= POSITION.farm_bar) verdict = 'farm';
  else if (breakeven <= POSITION.watch_bar) verdict = 'watch';

  const why =
    `${verdict === 'farm' ? 'Farming clears its costs' : verdict === 'watch' ? 'Farming needs a listing the snapshot considers plausible' : 'Farming cannot repay its own gas'}: ` +
    `a $${Math.round(capital)} position in $${Math.round(tvl).toLocaleString('en-US')} of TVL claims ` +
    `${(share * 100).toExponential(1)}% of the pools, worth about $${allocation.toFixed(2)} if it lists; ` +
    `minus $${gas} gas and $${carry.toFixed(2)} of carry, that is $${net.toFixed(2)} net, ` +
    `${(moic * 100).toFixed(1)}% of the capital against a ${Math.round(POSITION.farm_bar * 100)}% bar. ` +
    `The snapshot puts its odds of listing at ${Math.round(odds * 100)}%, so the expected value is $${expected.toFixed(2)}.`;


  // The ticket whose expected allocation equals one gas payment at these odds: the smallest position
  // where the plan is not underwater before it starts, printed on the row so a size is never implied.
  const perDollar = allocation / capital;
  const min_ticket = Math.ceil(gas / Math.max(odds * perDollar, 1e-12) / 100) * 100;

  return { verdict, why, net, moic, breakeven, min_ticket };
}

/** The evidence every row carries, computed once per build. */
export function buildSignals(snapshot: Snapshot, rows: RadarRow[]): Signals {
  let model = null;
  try {
    model = fitLaunchOdds(snapshot.protocols);
  } catch {
    model = null;
  }

  const byProtocol = new Map(snapshot.protocols.map((p) => [p.slug, p]));

  // Category multiple pools, from the protocols that already trade: the distribution a redraw would
  // sample. A thin category draws from the whole universe instead, and says so through its spread.
  const pools = new Map<string, number[]>();
  const globalPool: number[] = [];
  for (const p of snapshot.protocols) {
    if (!(typeof p.mcap_usd === 'number' && p.mcap_usd > 0 && p.tvl_usd > 0)) continue;
    const m = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(m) || m <= 0) continue;
    const cat = p.category ?? 'Uncategorised';
    if (!pools.has(cat)) pools.set(cat, []);
    pools.get(cat)!.push(m);
    globalPool.push(m);
  }

  // The protocols a reader can actually compare against: those that trade, with a usable multiple,
  // grouped by category so a Lending row is compared with Lending and not with a bridge.
  const traded: Array<{ slug: string; name: string; category: string; tvl: number; multiple: number }> = [];
  for (const p of snapshot.protocols) {
    if (!(typeof p.mcap_usd === 'number' && p.mcap_usd > 0 && p.tvl_usd > 0)) continue;
    const m = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(m) || m <= 0) continue;
    traded.push({ slug: p.slug, name: p.name, category: p.category ?? 'Uncategorised', tvl: p.tvl_usd, multiple: m });
  }

  // The fixed board each redraw is compared against.
  const baseValues = rows.map((r) => r.implied_value_usd);

  const rng = mulberry32(RANK_SEED);
  const draws = new Map<string, number[]>();
  for (const r of rows) {
    const pool = (pools.get(r.category ?? 'Uncategorised') ?? []).length >= 4
      ? pools.get(r.category ?? 'Uncategorised')!
      : globalPool.length > 0 ? globalPool : [0.2];
    const factor = r.tvl_usd > 0 ? r.implied_value_usd / (r.tvl_usd * Math.max(r.category_multiple, 1e-9)) : 1;
    const list: number[] = [];
    for (let i = 0; i < RANK_DRAWS; i += 1) {
      const m = pool[Math.floor(rng() * pool.length) % pool.length]!;
      list.push(r.tvl_usd * m * factor);
    }
    draws.set(r.slug, list);
  }

  const out: Signals['bySlug'] = new Map();
  for (const r of rows) {
    const protocol = byProtocol.get(r.slug);
    let odds = 0.5;
    if (model !== null && protocol !== undefined) {
      try {
        odds = predictOdds(model, protocol);
      } catch {
        odds = 0.5;
      }
    }

    // Comparables: the three traded protocols nearest in TVL inside the category, widening to the
    // whole universe only when the category has fewer than three. Distance is in log TVL, so a $10M
    // protocol is compared with $30M and $3M alike rather than only with its own size.
    const cat = r.category ?? 'Uncategorised';
    const inCat = traded.filter((t) => t.category === cat);
    const poolOf = inCat.length >= 3 ? inCat : traded;
    const readMultiple = r.tvl_usd > 0 ? r.implied_value_usd / r.tvl_usd : 0;
    const nearest = poolOf
      .filter((t) => t.slug !== r.slug)
      .sort((a, b) => Math.abs(Math.log(a.tvl / Math.max(r.tvl_usd, 1))) - Math.abs(Math.log(b.tvl / Math.max(r.tvl_usd, 1))))
      .slice(0, 3)
      .map((t) => ({ slug: t.slug, name: t.name, tvl_usd: Math.round(t.tvl), multiple: round2(t.multiple) }));
    const multiples = inCat.map((t) => t.multiple);
    const pctl = multiples.length === 0 ? 0 : Math.round((multiples.filter((m) => m <= readMultiple).length / multiples.length) * 100);

    const list = draws.get(r.slug) ?? [];
    const rankOf = (v: number): number => 1 + baseValues.filter((b) => b > v).length;
    const ranks = list.map(rankOf);
    const v = verdictFor(r, odds);

    out.set(r.slug, {
      odds: round4(odds),
      rank_p10: Math.max(1, Math.round(quantile(ranks, 0.1))),
      rank_p50: Math.max(1, Math.round(quantile(ranks, 0.5))),
      rank_p90: Math.max(1, Math.round(quantile(ranks, 0.9))),
      verdict: v.verdict,
      min_ticket_usd: v.min_ticket,
      verdict_why: v.why,
      moic: round2(v.moic),
      breakeven: round4(Math.min(v.breakeven, 99)),
      peers: nearest,
      pctl,
      pctl_n: multiples.length,
    });
  }

  // Ten buckets by predicted odds against what actually happened in each: the honest test of a
  // probability. A model that is right in the mean but wrong at the ends shows up here and nowhere else.
  const cal = (() => {
    if (model === null) return [];
    const pairs = snapshot.protocols.map((p) => {
      let q = 0.5;
      try {
        q = predictOdds(model, p);
      } catch {
        q = 0.5;
      }
      return { q, y: isPreToken(p) ? 0 : 1 };
    }).sort((a, b) => a.q - b.q);
    const bins: { p: number; o: number; n: number }[] = [];
    for (let b = 0; b < 10; b++) {
      const slice = pairs.slice(Math.floor(b * pairs.length / 10), Math.floor((b + 1) * pairs.length / 10));
      if (slice.length === 0) continue;
      const pq = slice.reduce((t, s) => t + s.q, 0) / slice.length;
      const oy = slice.reduce((t, s) => t + s.y, 0) / slice.length;
      bins.push({ p: round4(pq), o: round4(oy), n: slice.length });
    }
    return bins;
  })();

  const model_eval = model === null ? null : {
    cv_auc_mean: round4(model.cv_auc_mean),
    cv_auc_sd: round4(model.cv_auc_sd),
    brier: round4(model.brier),
    base_rate: round4(model.base_rate),
    folds: model.cv.length,
    bootstrap: RANK_DRAWS,
    positives: model.positives,
    protocols: snapshot.protocols.length,
    fold_auc: model.cv.map((c) => round4(c.auc)),
    terms: (model as unknown as { ablation?: { f: string; d: number }[] }).ablation ?? [],
    cal,
  };

  return { model_eval, bySlug: out };
}

/** The board with its evidence attached: what data.js serialises. */
export function withSignals(radar: RadarData, signals: Signals): RadarData {
  const rows = radar.rows.map((r) => {
    const s = signals.bySlug.get(r.slug);
    return s === undefined ? r : { ...r, ...s };
  });
  return { ...radar, rows, model_eval: signals.model_eval };
}
