// Pure statistics used by the analysis. No I/O here, so the same code runs in Node tests,
// the local server and the Cloudflare Pages Function.

export const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

export function std(xs) {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
}

export function cov(xs, ys) {
  const mx = mean(xs), my = mean(ys);
  let s = 0;
  for (let i = 0; i < xs.length; i++) s += (xs[i] - mx) * (ys[i] - my);
  return s / (xs.length - 1);
}

// OLS slope of y on x (minimum-variance hedge ratio).
export function beta(y, x) {
  const v = cov(x, x);
  return v > 0 ? cov(y, x) / v : 0;
}

export function r2(y, x) {
  const sx = std(x), sy = std(y);
  if (!sx || !sy) return 0;
  const c = cov(x, y) / (sx * sy);
  return c * c;
}

export function quantile(xs, q) {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return NaN;
  const pos = (s.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

export const median = (xs) => quantile(xs, 0.5);

// Simple returns from a price series.
export function returns(px) {
  const out = [];
  for (let i = 1; i < px.length; i++) out.push(px[i] / px[i - 1] - 1);
  return out;
}

// Weighted basket returns with fixed weights (weights sum to 1 over the given series).
export function basket(seriesList, weights) {
  const n = seriesList[0].length, out = new Array(n).fill(0);
  seriesList.forEach((s, j) => { for (let i = 0; i < n; i++) out[i] += weights[j] * s[i]; });
  return out;
}

// Share of volatility removed by a hedge of size b (short b units of x per unit of y).
export function volReduction(y, x, b) {
  const raw = std(y);
  if (!raw) return 0;
  const hedged = y.map((v, i) => v - b * x[i]);
  return 1 - std(hedged) / raw;
}

/**
 * Walk-forward test: fit beta on `fitBars`, test on the next `testBars`, roll by `testBars`.
 * Returns one entry per fold with the fitted beta and the out-of-sample vol reduction.
 */
export function walkForward(y, x, fitBars, testBars) {
  const folds = [];
  for (let start = 0; start + fitBars + testBars <= y.length; start += testBars) {
    const fy = y.slice(start, start + fitBars), fx = x.slice(start, start + fitBars);
    const ty = y.slice(start + fitBars, start + fitBars + testBars), tx = x.slice(start + fitBars, start + fitBars + testBars);
    const b = beta(fy, fx);
    folds.push({ start: start + fitBars, beta: b, reduction: volReduction(ty, tx, b) });
  }
  return folds;
}

// Effective number of independent bets: (sum w_i sigma_i)^2 / sigma_p^2, bounded to [1, N].
export function effectiveBets(seriesList, weights) {
  const p = basket(seriesList, weights);
  const sp = std(p);
  if (!sp) return 1;
  const num = seriesList.reduce((a, s, j) => a + weights[j] * std(s), 0);
  return Math.min(seriesList.length, Math.max(1, (num / sp) ** 2));
}

// Each holding's share of the basket variance (sums to 1).
export function riskShares(seriesList, weights) {
  const p = basket(seriesList, weights);
  const vp = cov(p, p);
  return seriesList.map((s, j) => (vp ? (weights[j] * cov(s, p)) / vp : 0));
}

export const BANDS = [
  { key: 'mostly', label: 'Mostly SOL', min: 0.35 },
  { key: 'partly', label: 'Partly SOL', min: 0.20 },
  { key: 'barely', label: 'Barely SOL', min: 0.05 },
  { key: 'none', label: 'Hardly SOL', min: -Infinity },
];

/**
 * Wallet grade from walk-forward folds (spec from notes/r8_fable.md):
 * score = 25th percentile fold reduction. The optional demotion (drop a band when beta is unstable or a
 * fold made the wallet worse) is off: in the calibration study (scripts/study.mjs) it did not separate
 * Barely from Hardly SOL, so it is kept only as a reported variant.
 */
export function grade(folds, { demote = false } = {}) {
  if (folds.length < 4) return { band: BANDS[3], score: null, reason: 'not enough history' };
  const reds = folds.map((f) => f.reduction), betas = folds.map((f) => f.beta);
  const score = quantile(reds, 0.25);
  let idx = BANDS.findIndex((b) => score >= b.min);
  const m = mean(betas), cv = m ? std(betas) / Math.abs(m) : Infinity;
  const anyWorse = reds.some((r) => r < 0);
  const capped = demote && (cv > 0.4 || anyWorse) && idx < BANDS.length - 1;
  if (capped) idx += 1;
  if (demote && anyWorse && score < 0.05) idx = BANDS.length - 1;
  return {
    band: BANDS[idx], score, min: Math.min(...reds), max: Math.max(...reds),
    betaCv: cv, anyWorse, capped,
  };
}
