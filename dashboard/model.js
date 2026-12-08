// Token Radar statistics: launch odds, size curve, bootstrap ranks, farm economics. ESM, no imports.

const DAY_MS = 86_400_000;
const AS_OF_MS = Date.UTC(2026, 10, 14); // snapshot date; lane() can override
const AGE_FILL_DAYS = 540; // fallback age
const GROWTH_CLIP = [-50, 150]; // 7d %, in percent
const L2 = 1.0, LR = 0.6, EPOCHS = 900, FOLDS = 5; // fixed so runs repeat
const RATE_PRIOR = 4; // prior pseudo-rows
const HUBER_DELTA = 1.345, HUBER_SCALE_FLOOR = 0.35; // 95% efficiency, MAD floor
const MCAP_MIN = 1e5, MCAP_MAX = 2e11; // cap clamp
const ODDS_CLIP = [1e-4, 1 - 1e-4]; // keeps logit finite
const AGE_KNEE_DAYS = 1095; // rate doubles past 3y

const FEATURES = [
  'log_tvl', 'log_age', 'age_known', 'growth_7d', 'log_cat_ratio', 'cat_token_rate',
  'age_tail', 'log_chains', 'growth_rel',
];

// Numeric helpers: each answers for empty input, because the page must not show NaN.
const num = (v, f) => (typeof v === 'number' && Number.isFinite(v) ? v : f);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
const sd = (a) => (a.length < 2 ? 0 : Math.sqrt(mean(a.map((v) => (v - mean(a)) ** 2))));
const sigmoid = (z) => 1 / (1 + Math.exp(-clamp(z, -30, 30))); // clamped so exp() cannot overflow
const logit = (p) => { const q = clamp(p, ODDS_CLIP[0], ODDS_CLIP[1]); return Math.log(q / (1 - q)); };
const brier = (ys, ps) => (ys.length ? mean(ps.map((p, i) => (p - ys[i]) ** 2)) : 0);
// The snapshot's own definition of "listed": a market cap or a CoinGecko id.
const hasToken = (p) => num(p.mcap_usd, 0) > 0 || (typeof p.gecko_id === 'string' && p.gecko_id.length > 0);

function quantile(values, q) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b), pos = (s.length - 1) * clamp(q, 0, 1), lo = Math.floor(pos);
  return lo === Math.ceil(pos) ? s[lo] : s[lo] + (s[lo + 1] - s[lo]) * (pos - lo);
}
const median = (values) => quantile(values, 0.5);

function ageDays(listedAt, refDay) {
  const m = typeof listedAt === 'string' && /^(\d{4})-(\d{2})-(\d{2})/.exec(listedAt);
  if (!m) return null;
  const days = refDay - Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY_MS);
  return days > 0 ? days : null; // a future date is an error
}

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

function auc(ys, ps) {
  let pos = 0, neg = 0, wins = 0;
  for (let i = 0; i < ys.length; i += 1) {
    if (ys[i] !== 1) { neg += 1; continue; }
    pos += 1;
    for (let j = 0; j < ys.length; j += 1) {
      if (ys[j] === 1) continue;
      wins += ps[i] > ps[j] ? 1 : ps[i] === ps[j] ? 0.5 : 0;
    }
  }
  return pos && neg ? wins / (pos * neg) : 0.5;
}

export function lane(p, asOfMs) {
  const tvl = Math.max(num(p.tvl_usd, 0), 1);
  const reference = num(asOfMs, 0) > 1e12 ? num(asOfMs, AS_OF_MS) : AS_OF_MS;
  const age = ageDays(p.listed_at, Math.floor(reference / DAY_MS)), growth = num(p.change_7d, 0);
  return {
    slug: typeof p.slug === 'string' ? p.slug : '', name: typeof p.name === 'string' ? p.name : '',
    category: typeof p.category === 'string' && p.category ? p.category : 'Unknown',
    tvl_usd: tvl, log_tvl: Math.log(tvl), age_days: age,
    age_known: age === null ? 0 : 1, // a missing date is a signal
    growth_raw: growth, growth_7d: clamp(growth, GROWTH_CLIP[0], GROWTH_CLIP[1]),
    chains: Array.isArray(p.chains) ? p.chains.length : 0,
    mcap_usd: num(p.mcap_usd, 0), listed: hasToken(p) ? 1 : 0,
  };
}

function contextOf(rows) {
  const lanes = rows.map((p) => lane(p));
  const groups = new Map(), tvls = [], ages = [];
  let pos = 0;
  for (const l of lanes) {
    tvls.push(l.tvl_usd);
    if (l.age_days !== null) ages.push(l.age_days);
    pos += l.listed;
    if (!groups.has(l.category)) groups.set(l.category, { tvl: [], growth: [], pos: 0, n: 0 });
    const b = groups.get(l.category);
    b.tvl.push(l.tvl_usd); b.growth.push(l.growth_7d); b.pos += l.listed; b.n += 1;
  }
  const cat_median = {}, token_rate = {}, cat_growth = {};
  const gTvl = tvls.length ? median(tvls) : 1, gRate = lanes.length ? pos / lanes.length : 0;
  for (const [c, b] of groups) {
    cat_median[c] = b.tvl.length ? Math.max(median(b.tvl), 1) : gTvl;
// Shrunk toward the universe rate: a three-row category cannot claim 100%.
    token_rate[c] = (b.pos + RATE_PRIOR * gRate) / (b.n + RATE_PRIOR);
    cat_growth[c] = median(b.growth);
  }
  return {
    cat_median, token_rate, cat_growth, global_median_tvl: Math.max(gTvl, 1), global_token_rate: gRate,
    unknown_age_days: ages.length ? Math.max(median(ages), 1) : AGE_FILL_DAYS,
  };
}

const vectorFor = (ctx, l) => {
  const age = Math.log(Math.max(l.age_days === null ? ctx.unknown_age_days : l.age_days, 1));
  const cat = num(ctx.cat_median[l.category], ctx.global_median_tvl);
  return [
    l.log_tvl, age, l.age_known, l.growth_7d, Math.log(Math.max(l.tvl_usd, 1) / Math.max(cat, 1)),
    num(ctx.token_rate[l.category], ctx.global_token_rate), Math.max(0, age - Math.log(AGE_KNEE_DAYS)),
    Math.log(1 + l.chains), l.growth_7d - num(ctx.cat_growth[l.category], 0),
  ];
};

function logisticFit(X, ys) {
  const k = X[0].length, mu = new Array(k).fill(0), sigma = new Array(k).fill(1);
  for (let j = 0; j < k; j += 1) {
    mu[j] = mean(X.map((r) => r[j]));
    const v = mean(X.map((r) => (r[j] - mu[j]) ** 2));
    sigma[j] = v > 1e-12 ? Math.sqrt(v) : 1;
  }
  const z = (row) => [1, ...row.map((v, j) => (v - mu[j]) / sigma[j])];
  const Z = X.map(z), w = new Array(k + 1).fill(0);
  for (let epoch = 0; epoch < EPOCHS; epoch += 1) {
    const grad = new Array(k + 1).fill(0);
    for (let i = 0; i < Z.length; i += 1) {
      const d = sigmoid(Z[i].reduce((s, v, j) => s + v * w[j], 0)) - ys[i];
      for (let j = 0; j <= k; j += 1) grad[j] += d * Z[i][j];
    }
    for (let j = 0; j <= k; j += 1) w[j] -= (LR * (grad[j] + (j === 0 ? 0 : L2 * w[j]))) / Z.length;
  }
  return { w, mu, sigma, score: (rows) => rows.map((r) => sigmoid(z(r).reduce((s, v, j) => s + v * w[j], 0))) };
}

export function fitLaunchOdds(train) {
  const rows = Array.isArray(train) ? train.filter((p) => p && typeof p === 'object') : [];
  const ctxAll = contextOf(rows);
  if (!rows.length) {
    return {
      weights: new Array(FEATURES.length + 1).fill(0), mean: new Array(FEATURES.length).fill(0),
      sd: new Array(FEATURES.length).fill(1), features: [...FEATURES], auc: 0.5, brier: 0.25,
      base_rate: 0.5, n: 0, positives: 0, cv: [], cv_auc_mean: 0.5, cv_auc_sd: 0, ...ctxAll,
      fit: { l2: L2, lr: LR, epochs: EPOCHS, folds: FOLDS },
    };
  }
  const lanes = rows.map((p) => lane(p)), ys = lanes.map((l) => l.listed), cv = [];
  for (let fold = 0; fold < FOLDS; fold += 1) {
    const tr = [], te = [];
    for (let i = 0; i < lanes.length; i += 1) (i % FOLDS === fold ? te : tr).push(i);
    if (!tr.length || !te.length) continue;
// Rebuilt from the training fold alone, so category stats cannot leak.
    const ctx = contextOf(tr.map((i) => rows[i]));
    const fit = logisticFit(tr.map((i) => vectorFor(ctx, lanes[i])), tr.map((i) => ys[i]));
    const truth = te.map((i) => ys[i]), probs = fit.score(te.map((i) => vectorFor(ctx, lanes[i])));
    cv.push({ auc: auc(truth, probs), brier: brier(truth, probs), n: truth.length });
  }
  const X = lanes.map((l) => vectorFor(ctxAll, l)), full = logisticFit(X, ys), inSample = full.score(X);
  const aucs = cv.map((c) => c.auc);
  return {
    weights: full.w, mean: full.mu, sd: full.sigma, features: [...FEATURES],
    auc: aucs.length ? mean(aucs) : auc(ys, inSample),
    brier: cv.length ? mean(cv.map((c) => c.brier)) : brier(ys, inSample),
    auc_insample: auc(ys, inSample), brier_insample: brier(ys, inSample),
    base_rate: mean(ys), n: lanes.length, positives: ys.reduce((a, b) => a + b, 0),
    cv, cv_auc_mean: aucs.length ? mean(aucs) : 0.5, cv_auc_sd: sd(aucs),
    ...ctxAll,
    fit: { l2: L2, lr: LR, epochs: EPOCHS, folds: FOLDS, rate_prior: RATE_PRIOR },
  };
}

export function predictOdds(model, p) {
  if (!model || !Array.isArray(model.weights) || !p) return 0.5;
  const ctx = {
    ...model, cat_median: model.cat_median || {}, token_rate: model.token_rate || {},
    cat_growth: model.cat_growth || {}, global_median_tvl: num(model.global_median_tvl, 1),
    global_token_rate: num(model.global_token_rate, 0.2), unknown_age_days: num(model.unknown_age_days, AGE_FILL_DAYS),
  };
  const mu = FEATURES.map((_, j) => num((model.mean || [])[j], 0));
  const sigma = FEATURES.map((_, j) => num((model.sd || [])[j], 1) || 1), w = model.weights;
  const z = vectorFor(ctx, lane(p)).reduce((s, v, j) => s + w[j + 1] * ((v - mu[j]) / sigma[j]), w[0]);
  return clamp(sigmoid(z), 1e-6, 1 - 1e-6);
}

// Weighted least squares: normal equations with a 1e-8 ridge, then Gauss-Jordan with pivoting.
function weightedSolve(X, y, w) {
  const k = X[0].length, M = Array.from({ length: k }, () => new Array(k + 1).fill(0));
  for (let i = 0; i < X.length; i += 1) {
    for (let a = 0; a < k; a += 1) {
      M[a][k] += w[i] * X[i][a] * y[i];
      for (let c = 0; c < k; c += 1) M[a][c] += w[i] * X[i][a] * X[i][c];
    }
  }
  for (let c = 0; c < k; c += 1) {
    M[c][c] += 1e-8; // ridge, so a collinear design stays solvable
    let p = c;
    for (let r = c + 1; r < k; r += 1) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c];
    if (Math.abs(d) < 1e-12) continue;
    for (let r = 0; r < k; r += 1) {
      const f = r === c ? 0 : M[r][c] / d;
      if (!f) continue;
      for (let j = c; j <= k; j += 1) M[r][j] -= f * M[c][j];
    }
  }
  return M.map((row, i) => (Math.abs(row[i]) < 1e-12 ? 0 : row[k] / row[i]));
}

// IRLS Huber regression of log(mcap) on log(TVL), log(age) and logit(odds): the multiple is winsorised at
// its 10th/90th percentile and psi caps each residual; `r2` is held out, `r2_plain` on the raw target.
const EMPTY_CURVE = {
  a: Math.log(1e6), b: 0.5, c: 0, d: 0, r2: 0, rmse: 0, r2_plain: 0, rmse_plain: 0, n: 0,
  holdout_n: 0, resid: [], resid_sd: 0, beta: [], winsorised: 0, winsor_multiple: [],
};

export function fitSizeCurve(train, odds) {
  const rows = Array.isArray(train) ? train.filter((p) => p && typeof p === 'object') : [];
  const oddsOf = typeof odds === 'function' ? odds : (p) => predictOdds(odds, p);
  const usable = [];
  for (const p of rows) {
    const mcap = num(p.mcap_usd, 0);
    if (mcap <= 0) continue; // only a live token has a cap
    const l = lane(p);
    usable.push({
      slug: l.slug, log_mcap: Math.log(mcap), log_tvl: Math.log(Math.max(num(p.tvl_usd, 0), 1)),
      log_age: Math.log(Math.max(l.age_days === null ? AGE_FILL_DAYS : l.age_days, 1)),
      logit_odds: logit(clamp(num(oddsOf(p), 0.5), 0.01, 0.99)),
    });
  }
  if (usable.length < 12) return { ...EMPTY_CURVE };

  const ordered = [...usable].sort((x, y) => x.log_tvl - y.log_tvl || (x.slug < y.slug ? -1 : 1));
  const fitRows = [], holdRows = [];
  ordered.forEach((r, i) => (i % FOLDS === 0 ? holdRows : fitRows).push(r));
  if (fitRows.length < 8 || holdRows.length < 3) {
    return { ...EMPTY_CURVE, n: fitRows.length, holdout_n: holdRows.length };
  }

  const mult = fitRows.map((r) => Math.exp(r.log_mcap - r.log_tvl)).sort((a, b) => a - b);
  const lo = clamp(quantile(mult, 0.1), 1e-4, 1), hi = clamp(quantile(mult, 0.9), 1, 1e4);
  const winsor = (r) => r.log_tvl + clamp(r.log_mcap - r.log_tvl, Math.log(lo), Math.log(hi));

  const design = (r) => [1, r.log_tvl, r.log_age, r.logit_odds];
  const X = fitRows.map(design), y = fitRows.map(winsor);
  const at = (beta, i) => y[i] - X[i].reduce((s, v, j) => s + v * beta[j], 0);
  let beta = weightedSolve(X, y, new Array(fitRows.length).fill(1));
  for (let iter = 0; iter < 40; iter += 1) {
    const resid = X.map((_, i) => at(beta, i));
    const scale = Math.max(1.4826 * median(resid.map((r) => Math.abs(r))), HUBER_SCALE_FLOOR);
    beta = weightedSolve(X, y, resid.map((r) => (Math.abs(r) / scale <= HUBER_DELTA ? 1 : HUBER_DELTA / (Math.abs(r) / scale))));
  }

  const predict = (r) => clamp(design(r).reduce((s, v, j) => s + v * beta[j], 0), Math.log(MCAP_MIN), Math.log(MCAP_MAX));
  const preds = holdRows.map(predict);
  const score = (truth) => {
    const ss = truth.reduce((s, t, i) => s + (t - preds[i]) ** 2, 0);
    const tot = truth.reduce((s, t) => s + (t - mean(truth)) ** 2, 0);
    return { r2: tot > 1e-12 ? 1 - ss / tot : 0, rmse: Math.sqrt(ss / Math.max(truth.length, 1)) };
  };
  const held = score(holdRows.map(winsor)), plain = score(holdRows.map((r) => r.log_mcap));
  const fitResid = X.map((_, i) => at(beta, i));
  return {
    a: beta[0], b: beta[1], c: beta[2], d: beta[3],
    r2: held.r2, rmse: held.rmse, r2_plain: plain.r2, rmse_plain: plain.rmse,
    n: fitRows.length, holdout_n: holdRows.length, winsor_multiple: [lo, hi],
    winsorised: usable.filter((r) => winsor(r) !== r.log_mcap).length,
    resid: fitResid, resid_sd: sd(fitResid), beta, bounds_usd: [MCAP_MIN, MCAP_MAX],
  };
}

export function bootstrapRanks(rows, samples, seed) {
  const list = Array.isArray(rows) ? rows : [];
  const reps = Math.max(1, Math.floor(num(samples, 200)));
  const rng = mulberry32(num(seed, 1));
  const mult = (r) => {
    const m = num(r.multiple, NaN);
    if (Number.isFinite(m) && m >= 0) return m;
    return Math.max(num(r.mcap_usd, 0), 0) / Math.max(num(r.tvl_usd, 0), 1);
  };
  const cat = (r) => (typeof r.category === 'string' && r.category ? r.category : 'Unknown');
  const groups = new Map(), pool = list.map(mult);
  for (const r of list) {
    if (!groups.has(cat(r))) groups.set(cat(r), []);
    groups.get(cat(r)).push(mult(r));
  }
  const fallback = pool.length ? pool : [0.2];
  const pct = (value, sample) => {
    let below = 0, ties = 0;
    for (const v of sample) { if (v < value) below += 1; else if (v === value) ties += 1; }
    return ((below + ties / 2) / sample.length) * 100;
  };
  return list.map((r) => {
    const own = groups.get(cat(r)) || [], source = own.length >= 4 ? own : fallback;
    const value = mult(r), draws = [];
    for (let s = 0; s < reps; s += 1) {
      const sample = Array.from({ length: source.length }, () => source[Math.floor(rng() * source.length)]);
      draws.push(pct(value, sample));
    }
    return { slug: r.slug, rank_p10: quantile(draws, 0.1), rank_p50: quantile(draws, 0.5), rank_p90: quantile(draws, 0.9) };
  });
}

// Assumptions; the 1.25x bar is policy, not a statistic.
const FARM_ASSUMPTIONS = {
  capital_usd: 5000, gas_usd: 60, hold_days: 90, float_pct: 0.12, airdrop_share: 0.04,
  capital_cost_apr: 0.05, exit_drift: 0, fdv_multiple: 0.35, min_allocation_usd: 150,
  farm_moic: 1.25, watch_moic: 0.75,
};
const usd = (value) => `$${Math.round(num(value, 0)).toLocaleString('en-US')}`;

// Farm economics: a share is capital / (TVL + capital); the pool is airdrop_share of the FDV.
export function farmEconomics(row, assume) {
  const a = { ...FARM_ASSUMPTIONS, ...(assume && typeof assume === 'object' ? assume : {}) };
  const tvl = Math.max(num(row && row.tvl_usd, 0), 1), odds = clamp(num(row && row.odds, 0.5), 0.001, 0.999);
  const fdv = num(row && row.expected_fdv_usd, tvl * Math.max(num(a.fdv_multiple, 0), 0.01));
  const cap = Math.max(num(a.capital_usd, 0), 1), gas = Math.max(num(a.gas_usd, 0), 0);
  const days = Math.max(num(a.hold_days, 0), 1), floatPct = clamp(num(a.float_pct, 0.12), 0.001, 1);
  const air = clamp(num(a.airdrop_share, 0), 0, 1), share = cap / (tvl + cap);
  const alloc = Math.max(fdv, 0) * air * share;
  const exit = alloc * clamp(floatPct / Math.max(air, 1e-9), 0, 1) * (1 + num(a.exit_drift, 0)) * odds;
  const carry = cap * Math.max(num(a.capital_cost_apr, 0), 0) * (days / 365), be = gas + carry;
  const moic = exit / Math.max(be, 1e-9);
  let verdict = 'skip';
  let reason;
  if (alloc < num(a.min_allocation_usd, 0)) {
    reason = `${usd(alloc)} on ${usd(tvl)} TVL is under the ${usd(a.min_allocation_usd)} dust floor`;
  } else if (moic >= num(a.farm_moic, 1.25)) {
    verdict = 'farm';
    reason = `${usd(exit)} risk-weighted against ${usd(be)} of cost: ${moic.toFixed(2)}x`;
  } else if (moic >= num(a.watch_moic, 0.75)) {
    verdict = 'watch';
    reason = `${moic.toFixed(2)}x misses the ${num(a.farm_moic, 1.25).toFixed(2)}x bar without losing money; wait for a better entry`;
  } else {
    reason = `${moic.toFixed(2)}x on ${usd(be)} of cost: the ${odds.toFixed(2)} launch odds do not pay for the deposit`;
  }
  return {
    capital_usd: cap, gas_usd: gas, hold_days: days, float_pct: floatPct,
    expected_allocation_usd: alloc, breakeven_value_usd: be, moic, verdict, why: reason,
    expected_fdv_usd: fdv, pool_share: share, risk_weighted_value_usd: exit, carry_usd: carry,
  };
}
