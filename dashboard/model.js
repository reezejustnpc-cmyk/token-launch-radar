// Token Radar statistics: launch odds, size curve, bootstrap ranks and farm economics.
//
// Everything is learned from the snapshot at run time; nothing is a hand-written list of names.
// Pure ESM with no imports, so the same file runs in Node and in the page.
//
//   1. Would this protocol have a token? Logistic regression over size, age, momentum and the
//      category's own tokenisation record, scored by 5-fold cross-validation.
//   2. If it did, how big? Robust (Huber) log-log regression of market cap on TVL, age and odds.
//   3. Is farming it worth the money? Pro-rata allocation, explicit assumptions, written reason.

/** Days are the age unit; every date in the snapshot is a plain YYYY-MM-DD. */
const DAY_MS = 86_400_000;

/** The snapshot's as_of, used when a caller has no reference date of its own: lane(p, asOf) can
 *  override it, and this constant keeps a bare lane(p) deterministic. */
const AS_OF_MS = Date.UTC(2026, 10, 14);

/** The snapshot's as_of as a fraction-free day number, so age arithmetic never touches time zones. */
const AS_OF_DAY = Math.floor(AS_OF_MS / DAY_MS);

/** Age imputed when a protocol carries no listing date: 18 months, near the snapshot's median.
 *  The model also gets an "age known" flag, so the fill shifts the intercept, not the story. */
const DEFAULT_UNKNOWN_AGE_DAYS = 540;

/** Seven-day changes reach +4448% here; unclipped one row would dominate a linear score. Growth is
 *  winsorised to [-50, +150]: a weekly doubling is already an outlier, a 50% bleed is a dead floor. */
const GROWTH_CLIP = [-50, 150];

/**
 * The six regressors, in coefficient order after the intercept: log TVL (size prior), log age
 * (maturity), the age flag (separates "no date" from "young"), winsorised growth (momentum), the
 * category TVL ratio (big for its business?) and the category token rate (that business's base
 * rate). Chain count was dropped after a cross-validated ablation: it moved AUC by under 0.005
 * because it is collinear with TVL.
 */
const FEATURES = [
  'log_tvl',
  'log_age',
  'age_known',
  'growth_7d',
  'log_cat_ratio',
  'cat_token_rate',
];

/** L2 strength, learning rate and epochs for the logistic fit, fixed so runs reproduce. */
const L2 = 1.0;
const LR = 0.6;
const EPOCHS = 900;

/** Folds for cross-validation: row i belongs to fold i % FOLDS. Index order never changes. */
const FOLDS = 5;

/** Pseudo-rows of prior on a category's token rate, so a three-row category cannot win. */
const RATE_PRIOR = 4;

/** Huber tuning: 1.345 is the 95%-efficiency constant for a normal, and the MAD scale is floored. */
const HUBER_DELTA = 1.345;
const HUBER_SCALE_FLOOR = 0.35;

/** Predicted caps are clamped to this band; see fitSizeCurve for why. */
const MCAP_MIN_USD = 1e5;
const MCAP_MAX_USD = 2e11;

/** Odds are clipped before the logit, so no finite input can produce an infinite regressor. */
const ODDS_CLIP = [1e-4, 1 - 1e-4];

// ---------------------------------------------------------------------------------------------
// Numeric helpers. Each has a defined answer for empty or degenerate input: the caller is a
// dashboard that must not render NaN.
// ---------------------------------------------------------------------------------------------

/** A finite number, else the fallback. Guards against null, NaN and Infinity from the snapshot. */
function num(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clamp(value, lo, hi) {
  return value < lo ? lo : value > hi ? hi : value;
}

function sigmoid(z) {
  // Clamping keeps Math.exp away from overflow; beyond +/-30 the probability is 0 or 1 to 12 digits.
  return 1 / (1 + Math.exp(-clamp(z, -30, 30)));
}

function logit(probability) {
  const p = clamp(probability, ODDS_CLIP[0], ODDS_CLIP[1]);
  return Math.log(p / (1 - p));
}

function mean(values) {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

function sd(values) {
  if (values.length < 2) return 0;
  const m = mean(values);
  let sq = 0;
  for (const v of values) sq += (v - m) * (v - m);
  return Math.sqrt(sq / values.length);
}

/** Linear-interpolated quantile; an empty list has no quantile, so it returns 0. */
function quantile(values, q) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * clamp(q, 0, 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function median(values) {
  return quantile(values, 0.5);
}

/** Days from a YYYY-MM-DD string to the reference day, or null when the date is unusable. */
function ageDays(listedAt, referenceDay) {
  if (typeof listedAt !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(listedAt);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (!Number.isFinite(ms)) return null;
  const days = referenceDay - Math.floor(ms / DAY_MS);
  // A future listing date is a data error, not a negative age.
  return days > 0 ? days : null;
}

/** Seeded PRNG: 32-bit Mulberry32. The bootstrap needs identical numbers in every run and browser,
 *  which rules out Math.random(); the whole state is the seed, so it is reproducible. */
export function mulberry32(seed) {
  let a = (Number.isFinite(seed) ? seed : 0) >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Mann-Whitney AUC with mid-ranks for ties; with one class absent nothing can be ranked. */
function auc(ys, ps) {
  const n = ys.length;
  let positives = 0;
  for (const y of ys) if (y === 1) positives += 1;
  const negatives = n - positives;
  if (positives === 0 || negatives === 0) return 0.5;
  const order = ps.map((p, i) => ({ p, y: ys[i] })).sort((a, b) => a.p - b.p);
  const ranks = new Array(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && order[j + 1].p === order[i].p) j += 1;
    const midRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k += 1) ranks[k] = midRank;
    i = j + 1;
  }
  let rankSum = 0;
  for (let k = 0; k < n; k += 1) if (order[k].y === 1) rankSum += ranks[k];
  return (rankSum - (positives * (positives + 1)) / 2) / (positives * negatives);
}

/** Mean squared error of a probability forecast: the Brier score. */
function brier(ys, ps) {
  if (ys.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < ys.length; i += 1) {
    const d = ps[i] - ys[i];
    sum += d * d;
  }
  return sum / ys.length;
}

/** The snapshot's own definition of "listed": a cap or a CoinGecko id. */
function hasToken(p) {
  return num(p.mcap_usd, 0) > 0 || (typeof p.gecko_id === 'string' && p.gecko_id.length > 0);
}

// ---------------------------------------------------------------------------------------------
// 1. Feature extraction
// ---------------------------------------------------------------------------------------------

/**
 * One protocol's raw feature vector. The last two features need the rest of the universe (a category
 * median and a category token rate), so lane() returns the protocol-level parts plus the category
 * key; fitLaunchOdds and predictOdds attach the universe-level parts. That split is what lets the
 * same lane() serve training, scoring and the dashboard.
 */
export function lane(p, asOfMs) {
  const tvl = Math.max(num(p.tvl_usd, 0), 1);
  // rows.map(lane) would pass the array index as asOfMs and date every protocol to 1970.
  const reference = num(asOfMs, 0) > 1e12 ? num(asOfMs, AS_OF_MS) : AS_OF_MS;
  const age = ageDays(p.listed_at, Math.floor(reference / DAY_MS));
  const growthRaw = num(p.change_7d, 0);
  return {
    slug: typeof p.slug === 'string' ? p.slug : '',
    name: typeof p.name === 'string' ? p.name : '',
    category: typeof p.category === 'string' && p.category ? p.category : 'Unknown',
    tvl_usd: tvl,
    log_tvl: Math.log(tvl),
    age_days: age,
    // The flag stops imputation masquerading as evidence: a missing date is itself a signal,
    // because pre-token protocols are often younger than the median listing.
    age_known: age === null ? 0 : 1,
    growth_raw: growthRaw,
    growth_7d: clamp(growthRaw, GROWTH_CLIP[0], GROWTH_CLIP[1]),
    chains: Array.isArray(p.chains) ? p.chains.length : 0,
    mcap_usd: num(p.mcap_usd, 0),
    listed: hasToken(p) ? 1 : 0,
  };
}

/** Universe statistics that turn lanes into full vectors. Fit-time statistics come from the training
 *  fold only; a fitted model carries them, so predictOdds never looks at the data again. */
function contextOf(rows) {
  const lanes = rows.map((p) => lane(p));
  const byCategory = new Map();
  const tokenCounts = new Map();
  const tvls = [];
  const ages = [];
  let positivesAll = 0;

  for (const l of lanes) {
    tvls.push(l.tvl_usd);
    if (l.age_days !== null) ages.push(l.age_days);
    if (l.listed === 1) positivesAll += 1;
    if (!byCategory.has(l.category)) byCategory.set(l.category, { tvl: [], pos: 0, n: 0 });
    const bucket = byCategory.get(l.category);
    bucket.tvl.push(l.tvl_usd);
    bucket.n += 1;
    bucket.pos += l.listed;
    tokenCounts.set(l.category, bucket);
  }

  const catMedian = {};
  const tokenRate = {};
  const globalMedian = tvls.length > 0 ? median(tvls) : 1;
  const globalRate = lanes.length > 0 ? positivesAll / lanes.length : 0;
  for (const [category, bucket] of byCategory) {
    catMedian[category] = bucket.tvl.length > 0 ? Math.max(median(bucket.tvl), 1) : globalMedian;
    // Shrunk toward the universe rate, so a three-row category cannot claim a 100% hit rate.
    tokenRate[category] = (bucket.pos + RATE_PRIOR * globalRate) / (bucket.n + RATE_PRIOR);
  }

  return {
    cat_median: catMedian,
    token_rate: tokenRate,
    global_median_tvl: Math.max(globalMedian, 1),
    global_token_rate: globalRate,
    // Unknown ages are filled with the training set's median age, so the fill value is learned,
    // not assumed; with no known ages at all, fall back to the documented 540-day constant.
    unknown_age_days: ages.length > 0 ? Math.max(median(ages), 1) : DEFAULT_UNKNOWN_AGE_DAYS,
  };
}

/** The six standardised-ready numbers for one lane inside a given context. */
function vectorFor(ctx, l) {
  const catMedian = num(ctx.cat_median[l.category], ctx.global_median_tvl);
  const rate = num(ctx.token_rate[l.category], ctx.global_token_rate);
  const age = l.age_days === null ? ctx.unknown_age_days : l.age_days;
  return [
    l.log_tvl,
    Math.log(Math.max(age, 1)),
    l.age_known,
    l.growth_7d,
    Math.log(Math.max(l.tvl_usd, 1) / Math.max(catMedian, 1)),
    rate,
  ];
}

/** Column means and population sds; zero-variance columns divide by 1, not 0. */
function standardiser(X) {
  const width = X[0].length;
  const mu = new Array(width).fill(0);
  const sigma = new Array(width).fill(1);
  for (let j = 0; j < width; j += 1) {
    let sum = 0;
    for (const row of X) sum += row[j];
    mu[j] = sum / X.length;
    let sq = 0;
    for (const row of X) sq += (row[j] - mu[j]) * (row[j] - mu[j]);
    const variance = sq / X.length;
    sigma[j] = variance > 1e-12 ? Math.sqrt(variance) : 1;
  }
  return { mu, sigma };
}

function standardiseRow(row, mu, sigma) {
  const out = [1];
  for (let j = 0; j < row.length; j += 1) out.push((row[j] - mu[j]) / sigma[j]);
  return out;
}

/**
 * Full-batch gradient descent on the L2-penalised log loss. Standardised features make one fixed
 * learning rate work for every column, which is why the fit is stable without a schedule. The
 * intercept is not penalised: shrinking it would bias the base rate.
 */
function trainLogistic(Z, ys) {
  const width = Z[0].length;
  const w = new Array(width).fill(0);
  const n = Z.length;
  for (let epoch = 0; epoch < EPOCHS; epoch += 1) {
    const grad = new Array(width).fill(0);
    for (let i = 0; i < n; i += 1) {
      const row = Z[i];
      let z = 0;
      for (let j = 0; j < width; j += 1) z += w[j] * row[j];
      const d = sigmoid(z) - ys[i];
      for (let j = 0; j < width; j += 1) grad[j] += d * row[j];
    }
    for (let j = 0; j < width; j += 1) {
      const penalty = j === 0 ? 0 : L2 * w[j];
      w[j] -= (LR * (grad[j] + penalty)) / n;
    }
  }
  return w;
}

function predictZ(w, row) {
  let z = 0;
  for (let j = 0; j < w.length; j += 1) z += w[j] * row[j];
  return sigmoid(z);
}

// ---------------------------------------------------------------------------------------------
// 2. Launch odds
// ---------------------------------------------------------------------------------------------

/**
 * Fit P(token) for the universe. Returns cross-validated metrics: an in-sample logistic fit on six
 * features flatters itself by construction. `weights` is the final all-data fit predictOdds uses.
 */
export function fitLaunchOdds(train) {
  const rows = Array.isArray(train) ? train.filter((p) => p && typeof p === 'object') : [];
  if (rows.length === 0) {
    // No data means no model. A flat 0.5 prior is the only honest answer, and every consumer is
    // written to survive a model whose weights are an intercept-only zero vector.
    return {
      weights: [0, 0, 0, 0, 0, 0, 0],
      mean: [0, 0, 0, 0, 0, 0],
      sd: [1, 1, 1, 1, 1, 1],
      features: [...FEATURES],
      auc: 0.5,
      brier: 0.25,
      base_rate: 0.5,
      n: 0,
      positives: 0,
      cv: [],
      cv_auc_mean: 0.5,
      cv_auc_sd: 0,
      ...contextOf([]),
      fit: { l2: L2, lr: LR, epochs: EPOCHS, folds: FOLDS },
    };
  }

  const lanes = rows.map((p) => lane(p));
  const ys = lanes.map((l) => l.listed);
  const baseRate = mean(ys);

  const cv = [];
  for (let fold = 0; fold < FOLDS; fold += 1) {
    const trainIdx = [];
    const testIdx = [];
    for (let i = 0; i < lanes.length; i += 1) (i % FOLDS === fold ? testIdx : trainIdx).push(i);
    // A fold can be empty (universe smaller than the fold count); the mean covers real folds only.
    if (trainIdx.length === 0 || testIdx.length === 0) continue;

    // Rebuilt from the training fold alone, so category stats cannot leak held-out labels.
    const ctx = contextOf(trainIdx.map((i) => rows[i]));
    const Xtr = trainIdx.map((i) => vectorFor(ctx, lanes[i]));
    const { mu, sigma } = standardiser(Xtr);
    const w = trainLogistic(Xtr.map((r) => standardiseRow(r, mu, sigma)), trainIdx.map((i) => ys[i]));
    const probs = testIdx.map((i) => predictZ(w, standardiseRow(vectorFor(ctx, lanes[i]), mu, sigma)));
    const truth = testIdx.map((i) => ys[i]);
    cv.push({ auc: auc(truth, probs), brier: brier(truth, probs), n: truth.length });
  }

  const ctx = contextOf(rows);
  const X = lanes.map((l) => vectorFor(ctx, l));
  const { mu, sigma } = standardiser(X);
  const weights = trainLogistic(X.map((r) => standardiseRow(r, mu, sigma)), ys);
  const inSample = X.map((r) => predictZ(weights, standardiseRow(r, mu, sigma)));

  const cvAucs = cv.map((c) => c.auc);
  const cvBriers = cv.map((c) => c.brier);

  return {
    weights,
    mean: mu,
    sd: sigma,
    features: [...FEATURES],
    // Held-out numbers: the honest ones. auc/brier are the cross-validated means, not the in-sample
    // fit, so a reader cannot mistake memorisation for skill.
    auc: cvAucs.length > 0 ? mean(cvAucs) : auc(ys, inSample),
    brier: cvBriers.length > 0 ? mean(cvBriers) : brier(ys, inSample),
    auc_insample: auc(ys, inSample),
    brier_insample: brier(ys, inSample),
    base_rate: baseRate,
    n: lanes.length,
    positives: ys.reduce((a, b) => a + b, 0),
    cv,
    cv_auc_mean: cvAucs.length > 0 ? mean(cvAucs) : 0.5,
    cv_auc_sd: sd(cvAucs),
    ...ctx,
    fit: { l2: L2, lr: LR, epochs: EPOCHS, folds: FOLDS, rate_prior: RATE_PRIOR },
  };
}

/** P(token) for one protocol under a fitted model. Always inside (0,1), never NaN. */
export function predictOdds(model, p) {
  if (!model || !Array.isArray(model.weights) || !p) return 0.5;
  const l = lane(p);
  const ctx = {
    cat_median: model.cat_median || {},
    token_rate: model.token_rate || {},
    global_median_tvl: num(model.global_median_tvl, 1),
    global_token_rate: num(model.global_token_rate, 0.2),
    unknown_age_days: num(model.unknown_age_days, DEFAULT_UNKNOWN_AGE_DAYS),
  };
  // A model may carry short mean/sd arrays; num() fills the gap instead of yielding NaN.
  const mu = FEATURES.map((_, j) => num((model.mean || [])[j], 0));
  const sigma = FEATURES.map((_, j) => num((model.sd || [])[j], 1) || 1);
  const row = standardiseRow(vectorFor(ctx, l), mu, sigma);
  return clamp(predictZ(model.weights, row), 1e-6, 1 - 1e-6);
}

// ---------------------------------------------------------------------------------------------
// 3. Size curve
// ---------------------------------------------------------------------------------------------

/** Weighted least squares for the 4-column size design; ridge-regularised so it never divides by 0. */
function weightedSolve(X, y, w) {
  const k = X[0].length;
  const A = Array.from({ length: k }, () => new Array(k).fill(0));
  const b = new Array(k).fill(0);
  for (let i = 0; i < X.length; i += 1) {
    const wi = w[i];
    const row = X[i];
    for (let a = 0; a < k; a += 1) {
      b[a] += wi * row[a] * y[i];
      for (let c = 0; c < k; c += 1) A[a][c] += wi * row[a] * row[c];
    }
  }
  // 1e-8 on the diagonal keeps a collinear design solvable instead of returning infinities.
  for (let a = 0; a < k; a += 1) A[a][a] += 1e-8;

  // Gaussian elimination with partial pivoting.
  for (let c = 0; c < k; c += 1) {
    let pivot = c;
    for (let r = c + 1; r < k; r += 1) if (Math.abs(A[r][c]) > Math.abs(A[pivot][c])) pivot = r;
    if (pivot !== c) {
      [A[c], A[pivot]] = [A[pivot], A[c]];
      [b[c], b[pivot]] = [b[pivot], b[c]];
    }
    const d = A[c][c];
    if (Math.abs(d) < 1e-12) continue;
    for (let r = 0; r < k; r += 1) {
      if (r === c) continue;
      const f = A[r][c] / d;
      if (f === 0) continue;
      for (let j = c; j < k; j += 1) A[r][j] -= f * A[c][j];
      b[r] -= f * b[c];
    }
  }
  return b.map((v, i) => (Math.abs(A[i][i]) < 1e-12 ? 0 : v / A[i][i]));
}

/**
 * IRLS Huber regression of log(mcap) on log(TVL), log(age) and logit(odds), with two defences against
 * this dataset's tails, both recorded in the result:
 *
 *   1. The multiple is winsorised at its own 10th/90th percentile (measured on the fit rows). A
 *      0.003x row counts a whole chain's deposits as its TVL; a 400x row prices an exchange's fee
 *      flow. Unclamped, those rows are most of the residual mass and the curve chases them.
 *   2. Residuals are weighted by Huber's psi: quadratic inside delta*scale, linear outside, with the
 *      scale taken from the MAD, which is itself resistant to the outliers it measures.
 *
 * `r2` is held-out on the winsorised target; `r2_plain` repeats the same predictions against the
 * untouched target, so the cost of the clamp is on the record.
 */
export function fitSizeCurve(train, odds) {
  const rows = Array.isArray(train) ? train.filter((p) => p && typeof p === 'object') : [];
  const oddsOf = typeof odds === 'function' ? odds : (p) => predictOdds(odds, p);

  const usable = [];
  for (const p of rows) {
    const mcap = num(p.mcap_usd, 0);
    const tvl = Math.max(num(p.tvl_usd, 0), 1);
    // Only a live token has a cap to regress on; a missing cap is not a zero.
    if (mcap <= 0) continue;
    const l = lane(p);
    usable.push({
      slug: l.slug,
      log_tvl: Math.log(tvl),
      log_age: Math.log(Math.max(l.age_days === null ? DEFAULT_UNKNOWN_AGE_DAYS : l.age_days, 1)),
      logit_odds: logit(clamp(num(oddsOf(p), 0.5), 0.01, 0.99)),
      log_mcap: Math.log(mcap),
    });
  }

  const empty = {
    a: Math.log(1e6), b: 0.5, c: 0, d: 0, r2: 0, rmse: 0, r2_plain: 0, rmse_plain: 0,
    n: 0, holdout_n: 0, resid: [], resid_sd: 0, beta: [], winsorised: 0, winsor_multiple: [],
  };
  if (usable.length < 12) return empty;

  // Deterministic holdout: sort by TVL, take every fifth row. A systematic sample on the size axis
  // keeps the held-out band's size mix matched; an index split would let one billion-dollar outlier
  // landing on one side decide r2.
  const ordered = [...usable].sort((x, y) => x.log_tvl - y.log_tvl || (x.slug < y.slug ? -1 : 1));
  const fitRows = [];
  const holdRows = [];
  ordered.forEach((r, i) => (i % FOLDS === 0 ? holdRows : fitRows).push(r));
  if (fitRows.length < 8 || holdRows.length < 3) {
    return { ...empty, n: fitRows.length, holdout_n: holdRows.length };
  }

  // 10% symmetric winsorisation of the multiple, with the bounds measured on the fit rows only so
  // the held-out band never informs them.
  const multiples = fitRows.map((r) => Math.exp(r.log_mcap - r.log_tvl)).sort((a, b) => a - b);
  const lo = clamp(quantile(multiples, 0.1), 1e-4, 1);
  const hi = clamp(quantile(multiples, 0.9), 1, 1e4);
  const winsor = (r) => r.log_tvl + clamp(r.log_mcap - r.log_tvl, Math.log(lo), Math.log(hi));

  const design = (r) => [1, r.log_tvl, r.log_age, r.logit_odds];
  const X = fitRows.map(design);
  const y = fitRows.map(winsor);
  let beta = weightedSolve(X, y, new Array(fitRows.length).fill(1));

  for (let iter = 0; iter < 40; iter += 1) {
    const resid = X.map((row, i) => y[i] - row.reduce((s, v, j) => s + v * beta[j], 0));
    const scale = Math.max(1.4826 * median(resid.map((r) => Math.abs(r))), HUBER_SCALE_FLOOR);
    // 1 inside the band, delta/|z| outside: one bounded influence per outlier.
    const next = resid.map((r) => (Math.abs(r) / scale <= HUBER_DELTA ? 1 : HUBER_DELTA / (Math.abs(r) / scale)));
    beta = weightedSolve(X, y, next);
  }

  const predict = (r) => {
    const raw = design(r).reduce((s, v, j) => s + v * beta[j], 0);
    // A linear extrapolation in three directions can leave the plausible range — a $50B TVL protocol
    // with high odds would imply a cap larger than any asset here. The [$100k, $200B] band never
    // binds on a real fit.
    return clamp(raw, Math.log(MCAP_MIN_USD), Math.log(MCAP_MAX_USD));
  };

  // One prediction per held-out row, scored twice: once against the winsorised target the model was
  // fitted on, once against the raw target, so the price of the clamp is on the record.
  const preds = holdRows.map(predict);
  const score = (truth) => {
    const ybar = mean(truth);
    let ss = 0;
    let tot = 0;
    for (let i = 0; i < truth.length; i += 1) {
      ss += (truth[i] - preds[i]) ** 2;
      tot += (truth[i] - ybar) ** 2;
    }
    // r2 is undefined when every held-out cap is identical; report 0 rather than NaN.
    return { r2: tot > 1e-12 ? 1 - ss / tot : 0, rmse: Math.sqrt(ss / Math.max(truth.length, 1)) };
  };
  const held = score(holdRows.map(winsor));
  const plain = score(holdRows.map((r) => r.log_mcap));
  const fitResid = X.map((row, i) => y[i] - row.reduce((s, v, j) => s + v * beta[j], 0));

  return {
    a: beta[0],
    b: beta[1],
    c: beta[2],
    d: beta[3],
    r2: held.r2,
    rmse: held.rmse,
    r2_plain: plain.r2,
    rmse_plain: plain.rmse,
    n: fitRows.length,
    holdout_n: holdRows.length,
    winsorised: usable.filter((r) => winsor(r) !== r.log_mcap).length,
    winsor_multiple: [lo, hi],
    resid: fitResid,
    resid_sd: sd(fitResid),
    beta,
    bounds_usd: [MCAP_MIN_USD, MCAP_MAX_USD],
  };
}

// ---------------------------------------------------------------------------------------------
// 4. Bootstrap ranks
// ---------------------------------------------------------------------------------------------

/**
 * Where a row's multiple sits inside its category's realised multiples, as a resampling band. Each
 * replicate draws the category's own sample size with replacement, so a 5-row category reports the
 * uncertainty it actually has.
 */
export function bootstrapRanks(rows, samples, seed) {
  const list = Array.isArray(rows) ? rows : [];
  const reps = Math.max(1, Math.floor(num(samples, 200)));
  const rng = mulberry32(num(seed, 1));
  const byCategory = new Map();
  const pool = [];

  const multipleOf = (r) => {
    const explicit = num(r.multiple, NaN);
    if (Number.isFinite(explicit) && explicit >= 0) return explicit;
    const tvl = Math.max(num(r.tvl_usd, 0), 1);
    return Math.max(num(r.mcap_usd, 0), 0) / tvl;
  };

  for (const r of list) {
    const m = multipleOf(r);
    const cat = typeof r.category === 'string' && r.category ? r.category : 'Unknown';
    if (!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat).push(m);
    pool.push(m);
  }
  // Fallback distribution for a category too thin to resample (or an empty universe).
  const fallbackPool = pool.length > 0 ? pool : [0.2];

  const pct = (value, sample) => {
    if (sample.length === 0) return 50;
    let below = 0;
    let ties = 0;
    for (const v of sample) {
      if (v < value) below += 1;
      else if (v === value) ties += 1;
    }
    return ((below + ties / 2) / sample.length) * 100;
  };

  return list.map((r) => {
    const cat = typeof r.category === 'string' && r.category ? r.category : 'Unknown';
    const own = byCategory.get(cat) || [];
    // Under four observations the category median is noise, so the row is ranked against the whole
    // universe instead; the answer stays comparable while it stops being overconfident.
    const source = own.length >= 4 ? own : fallbackPool;
    const value = multipleOf(r);
    const draws = [];
    for (let s = 0; s < reps; s += 1) {
      const sample = new Array(source.length);
      for (let i = 0; i < source.length; i += 1) {
        sample[i] = source[Math.floor(rng() * source.length) % source.length];
      }
      draws.push(pct(value, sample));
    }
    return {
      slug: r.slug,
      rank_p10: quantile(draws, 0.1),
      rank_p50: quantile(draws, 0.5),
      rank_p90: quantile(draws, 0.9),
    };
  });
}

// ---------------------------------------------------------------------------------------------
// 5. Farm economics
// ---------------------------------------------------------------------------------------------

/**
 * The assumptions a farm decision rests on: all parameters, so a reader can re-run the verdict under
 * their own gas, float or cost of capital. The 1.25x farm bar is policy, not a statistic: a farm is
 * illiquid, ties capital for a quarter and can break at TGE, while a 4x bar would reject everything
 * in this snapshot.
 */
const FARM_ASSUMPTIONS = {
  capital_usd: 5000,
  gas_usd: 60,
  hold_days: 90,
  float_pct: 0.12,
  airdrop_share: 0.04,
  capital_cost_apr: 0.05,
  exit_drift: 0,
  fdv_multiple: 0.35,
  min_allocation_usd: 150,
  farm_moic: 1.25,
  watch_moic: 0.75,
};

/** Money, thousands separated, no cents: a dashboard row, not a ledger. */
function usd(value) {
  const v = Math.round(num(value, 0));
  return `$${v.toLocaleString('en-US')}`;
}

/**
 * Pro-rata farm economics for one row.
 *
 * A farming programme hands a share of supply to depositors, split pro-rata by deposit, so your
 * share is capital / (existing TVL + capital) — the existing TVL is the competition. The pool is
 * worth `airdrop_share` of the implied FDV. Only `float_pct` of supply trades at TGE, so a claim
 * bigger than the float cannot be sold at the mark and is haircut by min(1, float / airdrop_share).
 * The result is weighted by the launch odds, because a protocol with no token pays nothing.
 */
export function farmEconomics(row, assume) {
  const a = { ...FARM_ASSUMPTIONS, ...(assume && typeof assume === 'object' ? assume : {}) };
  const tvl = Math.max(num(row && row.tvl_usd, 0), 1);
  const odds = clamp(num(row && row.odds, 0.5), 0.001, 0.999);
  const fdv = num(row && row.expected_fdv_usd, tvl * Math.max(num(a.fdv_multiple, 0), 0.01));

  const capital = Math.max(num(a.capital_usd, 0), 1);
  const gas = Math.max(num(a.gas_usd, 0), 0);
  const holdDays = Math.max(num(a.hold_days, 0), 1);
  const floatPct = clamp(num(a.float_pct, 0.12), 0.001, 1);
  const share = capital / (tvl + capital);

  const allocation = Math.max(fdv, 0) * clamp(num(a.airdrop_share, 0), 0, 1) * share;
  const sellable = clamp(floatPct / Math.max(num(a.airdrop_share, 0), 1e-9), 0, 1);
  const exitValue = allocation * sellable * (1 + num(a.exit_drift, 0));
  const riskValue = exitValue * odds;

  // Capital comes home; what the farm burns is gas plus the cost of capital locked for the window.
  // Breakeven is the airdrop value that repays exactly those two.
  const carry = capital * Math.max(num(a.capital_cost_apr, 0), 0) * (holdDays / 365);
  const breakeven = gas + carry;
  const moic = riskValue / Math.max(breakeven, 1e-9);

  let verdict = 'skip';
  let reason;
  if (allocation < num(a.min_allocation_usd, 0)) {
    // A $40 airdrop is not a position.
    verdict = 'skip';
    reason = `pro-rata allocation of ${usd(allocation)} on ${usd(tvl)} TVL is below the ${usd(a.min_allocation_usd)} dust floor`;
  } else if (moic >= num(a.farm_moic, 1.25)) {
    verdict = 'farm';
    reason = `${usd(riskValue)} risk-weighted airdrop against ${usd(breakeven)} of gas and carry: ${moic.toFixed(2)}x`;
  } else if (moic >= num(a.watch_moic, 0.75)) {
    verdict = 'watch';
    reason = `${moic.toFixed(2)}x does not clear the ${num(a.farm_moic, 1.25).toFixed(2)}x bar but is not a loss; wait for a better entry`;
  } else {
    verdict = 'skip';
    reason = `${moic.toFixed(2)}x on ${usd(breakeven)} of cost: the ${odds.toFixed(2)} launch odds do not pay for the deposit`;
  }

  return {
    capital_usd: capital,
    gas_usd: gas,
    hold_days: holdDays,
    float_pct: floatPct,
    expected_allocation_usd: allocation,
    breakeven_value_usd: breakeven,
    moic,
    verdict,
    why: reason,
    expected_fdv_usd: fdv,
    pool_share: share,
    risk_weighted_value_usd: riskValue,
    carry_usd: carry,
  };
}