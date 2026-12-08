// Proves dashboard/model.js against the real snapshot. Run from the repo root:
//   node tools/model_test.mjs
// Prints the numbers a reader needs to judge the model, and exits non-zero if any of them is NaN.

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  mulberry32,
  lane,
  fitLaunchOdds,
  predictOdds,
  fitSizeCurve,
  bootstrapRanks,
  farmEconomics,
} from '../dashboard/model.js';

const here = dirname(fileURLToPath(import.meta.url));
const snapshotCandidates = [
  process.env.RADAR_SNAPSHOT,
  join(here, '..', '..', '..', 'kits', 'radar', 'token-radar-01-kit', 'input', 'snapshot.json'),
  join(here, '..', '..', 'input', 'snapshot.json'),
  '/home/agentuser/makefun/kits/radar/token-radar-01-kit/input/snapshot.json',
].filter(Boolean);
const snapshotPath = snapshotCandidates.find((path) => existsSync(path));
if (!snapshotPath) {
  console.error(`no snapshot found; tried:\n  ${snapshotCandidates.join('\n  ')}`);
  process.exit(2);
}
const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
const protocols = snapshot.protocols;

const fmt = (v, digits = 3) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(digits) : String(v));
const line = (label, value) => console.log(`${label.padEnd(34)} ${value}`);

console.log(`snapshot as_of ${snapshot.as_of}  protocols ${protocols.length}\n`);

// --- 1. rows and label balance -------------------------------------------------------------
const labelled = protocols.map((p) => ({ p, l: lane(p) }));
const positives = labelled.filter((x) => x.l.listed === 1).length;
const withMcap = protocols.filter((p) => (p.mcap_usd ?? 0) > 0).length;
line('protocols', protocols.length);
line('labelled "has token"', `${positives} (${fmt((100 * positives) / protocols.length, 1)}%)`);
line('with a market cap', withMcap);
line('categories', new Set(protocols.map((p) => p.category)).size);

// --- 2. launch odds -----------------------------------------------------------------------
const model = fitLaunchOdds(protocols);
line('odds base rate', fmt(model.base_rate, 3));
console.log('  fold  auc    brier   n');
model.cv.forEach((c, i) => console.log(`  ${i}     ${fmt(c.auc)}  ${fmt(c.brier)}  ${String(c.n).padStart(3)}`));
line('odds cv auc mean', fmt(model.cv_auc_mean));
line('odds cv auc sd', fmt(model.cv_auc_sd));
line('odds brier (cv mean)', `${fmt(model.brier)}  vs base ${fmt(model.base_rate * (1 - model.base_rate))}`);
line('odds auc in-sample', fmt(model.auc_insample));
line('odds weights', model.weights.map((w) => fmt(w, 2)).join(' '));

// --- 3. size curve ------------------------------------------------------------------------
const curve = fitSizeCurve(protocols, model);
line('size n (fit / holdout)', `${curve.n} / ${curve.holdout_n}`);
line('size a (intercept)', fmt(curve.a));
line('size b (log tvl)', fmt(curve.b));
line('size c (log age)', fmt(curve.c));
line('size d (logit odds)', fmt(curve.d ?? 0));
line('size r2 holdout', fmt(curve.r2));
line('size rmse holdout (log)', fmt(curve.rmse));
line('size r2 holdout, raw target', `${fmt(curve.r2_plain)} (winsor clamp costs this much)`);
line('size winsor band (x TVL)', `${fmt(curve.winsor_multiple[0])} .. ${fmt(curve.winsor_multiple[1])}  (${curve.winsorised} rows clamped)`);
line('size resid sd (fit)', fmt(curve.resid_sd ?? 0));

// --- 4. bootstrap ranks -------------------------------------------------------------------
const sampleRows = protocols
  .filter((p) => (p.mcap_usd ?? 0) > 0)
  .slice(0, 400)
  .map((p) => ({ slug: p.slug, category: p.category, multiple: p.mcap_usd / Math.max(p.tvl_usd, 1) }));

const ranks = bootstrapRanks(sampleRows, 300, 20261114);
const ranksAgain = bootstrapRanks(sampleRows, 300, 20261114);
const deterministic = ranks.every((r, i) => r.rank_p50 === ranksAgain[i].rank_p50);
console.log('\n  bootstrap ranks (300 resamples, seed 20261114)');
const named = ['aave-v2', 'lido', 'ssv-network'].map((slug) => ranks.find((x) => x.slug === slug)).filter(Boolean);
// Fall back to the first, middle and last row so the section always shows three bands.
const showed = named.length === 3 ? named : [ranks[0], ranks[Math.floor(ranks.length / 2)], ranks[ranks.length - 1]];
for (const r of showed) {
  console.log(`  ${(r.slug || '').padEnd(16)} p10 ${fmt(r.rank_p10, 1)}  p50 ${fmt(r.rank_p50, 1)}  p90 ${fmt(r.rank_p90, 1)}`);
}
line('bootstrap deterministic', deterministic ? 'yes (same seed, same ranks)' : 'NO');

// --- 5. farm verdicts ---------------------------------------------------------------------
// The dashboard's own path: the size curve prices the protocol, then the farm model divides the
// airdrop pool pro-rata against the TVL a depositor is competing with.
const DAYS = (iso, ref = Date.UTC(2026, 10, 14)) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  if (!m) return 540;
  const d = Math.round((ref - Date.UTC(+m[1], +m[2] - 1, +m[3])) / 86400000);
  return d > 0 ? d : 540;
};
const impliedFdv = (p, odds) => {
  const age = DAYS(p.listed_at);
  const z = curve.a + curve.b * Math.log(Math.max(p.tvl_usd, 1)) + curve.c * Math.log(age) + curve.d * Math.log(odds / (1 - odds));
  return Math.min(Math.max(Math.exp(z), 1e5), 2e11);
};

const assumptions = { capital_usd: 25000, gas_usd: 60, hold_days: 90, float_pct: 0.12 };
const priced = protocols
  .filter((p) => (p.mcap_usd ?? 0) === 0)
  .map((p) => {
    const odds = predictOdds(model, p);
    const fdv = impliedFdv(p, odds);
    const verdict = farmEconomics({ tvl_usd: p.tvl_usd, odds, expected_fdv_usd: fdv }, assumptions);
    return { p, odds, fdv, verdict };
  })
  .sort((a, b) => b.verdict.moic - a.verdict.moic);

const counts = priced.reduce((acc, r) => ({ ...acc, [r.verdict.verdict]: (acc[r.verdict.verdict] ?? 0) + 1 }), {});
console.log(`\n  farm verdicts ($25,000 capital, $60 gas, 90-day hold, 12% float, 4% airdrop)`);
line('  verdict spread', `farm ${counts.farm ?? 0} / watch ${counts.watch ?? 0} / skip ${counts.skip ?? 0}`);
// One row per verdict: the best farm, the best watch, and the worst row in the universe.
const bestOf = (kind) => priced.find((r) => r.verdict.verdict === kind);
const examples = [bestOf('farm') ?? priced[0], bestOf('watch') ?? priced[Math.floor(priced.length / 2)], priced[priced.length - 1]];
for (const { p, odds, fdv, verdict } of examples) {
  console.log(`  ${p.name} (${p.category}) odds ${fmt(odds)}  tvl ${fmt(p.tvl_usd / 1e6, 1)}M  implied fdv ${fmt(fdv / 1e6, 1)}M`);
  console.log(`    ${verdict.verdict.toUpperCase()}  alloc ${fmt(verdict.expected_allocation_usd, 0)}  breakeven ${fmt(verdict.breakeven_value_usd, 0)}  moic ${fmt(verdict.moic, 2)}`);
  console.log(`    ${verdict.why}`);
}

// --- 6. seeded rng sanity -----------------------------------------------------------------
const rng = mulberry32(42);
const draws = Array.from({ length: 5 }, () => rng());
line('\nrng draws (seed 42)', draws.map((v) => fmt(v, 6)).join(' '));

// --- 7. guards ----------------------------------------------------------------------------
let failures = 0;
const finite = (name, v) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    console.error(`FAIL ${name} is not finite: ${v}`);
    failures += 1;
  }
};
finite('auc', model.cv_auc_mean);
finite('brier', model.brier);
finite('r2', curve.r2);
finite('rmse', curve.rmse);
finite('a', curve.a);
finite('b', curve.b);
finite('c', curve.c);
for (const r of ranks) {
  finite(`rank ${r.slug} p10`, r.rank_p10);
  finite(`rank ${r.slug} p90`, r.rank_p90);
}

// Empty and degenerate inputs must not throw or produce NaN.
const empty = fitLaunchOdds([]);
finite('empty model auc', empty.auc);
const emptyCurve = fitSizeCurve([], model);
finite('empty curve r2', emptyCurve.r2);
const emptyRanks = bootstrapRanks([], 50, 7);
if (emptyRanks.length !== 0) {
  console.error('FAIL bootstrap on empty input should return no rows');
  failures += 1;
}
const single = farmEconomics({ tvl_usd: 0, odds: 0, expected_fdv_usd: 0 }, {});
finite('degenerate farm moic', single.moic);
finite('degenerate farm alloc', single.expected_allocation_usd);

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');