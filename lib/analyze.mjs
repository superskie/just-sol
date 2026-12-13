// Wallet analysis: how much of a Solana wallet's swings is just SOL, what a SOL hedge would and
// would not remove (walk-forward, out of sample), and how to size it.
import * as S from './stats.mjs';
import * as D from './data.mjs';

export const BAR_SECONDS = 4 * 3600;
export const BARS_PER_DAY = 6;
export const WINDOW_DAYS = 90;
export const MIN_DAYS = 60;
export const FIT_DAYS = 30;
export const TEST_DAYS = 7;
export const MAX_GRADED = 10;
export const MIN_POOL_USD = 20000;
export const MAX_GAP_SHARE = 0.35; // share of 4h bars with no trade before a coin is "too thin"
export const DUST_USD = 1;
export const MAX_PRICED = 240;
export const MIN_VOLUME_USD = 1000; // 24h volume under this: likely spam or an airdrop, not graded
export const OHLCV_LIMIT = 560; // 4h bars: 90 days plus a margin
export const SOL_FEE_RESERVE = 0.02; // SOL kept back for fees when suggesting a swap

// Forward-fill closes onto a grid of bar timestamps. Returns null where no price exists yet.
export function onGrid(grid, series) {
  const m = new Map(series);
  const out = [];
  let last = null, gaps = 0, first = null;
  // Seed with the last close before the window, so a quiet first bar does not drop a coin with history.
  for (const [t, p] of series) { if (t < grid[0]) { last = p; first = t; } else break; }
  for (const t of grid) {
    if (m.has(t)) { last = m.get(t); if (first === null) first = t; } else if (last !== null) gaps++;
    out.push(last);
  }
  return { px: out, gaps, first };
}

function compound(rs) { return rs.reduce((a, r) => a * (1 + r), 1) - 1; }

/**
 * Core math on aligned series, no I/O. `assets`: [{key, value, px:[...] }] where px is on the
 * shared grid (no nulls). `sol`: SOL prices on the same grid. `solDirect`: USD in SOL and LSTs.
 */
export function analyzeSeries({ assets, sol, solDirect, solPrice, solSwappable = solDirect }) {
  const solR = S.returns(sol);
  const items = assets.map((a) => ({ ...a, r: S.returns(a.px) }));
  if (solDirect >= 1) items.push({ key: 'SOL', value: solDirect, r: solR, isSol: true });
  const total = items.reduce((s, a) => s + a.value, 0);
  const w = items.map((a) => a.value / total);
  const series = items.map((a) => a.r);
  const bag = S.basket(series, w);

  const bagBeta = S.beta(bag, solR);
  const justSol = S.r2(bag, solR);
  const shares = S.riskShares(series, w);
  const perAsset = items.map((a, j) => ({
    key: a.key, weight: w[j], beta: a.isSol ? 1 : S.beta(a.r, solR), r2: a.isSol ? 1 : S.r2(a.r, solR),
    riskShare: shares[j], vol: S.std(a.r) * Math.sqrt(BARS_PER_DAY * 365),
  }));

  const fit = FIT_DAYS * BARS_PER_DAY, test = TEST_DAYS * BARS_PER_DAY;
  const folds = S.walkForward(bag, solR, fit, test);
  const grade = S.grade(folds);

  // Worst and best 7-day stretch after the first fit window, hedge sized on the 30 days before it.
  let worst = null, best = null;
  for (let t = fit; t + test <= bag.length; t += BARS_PER_DAY) {
    const b = S.beta(bag.slice(t - fit, t), solR.slice(t - fit, t));
    const raw = compound(bag.slice(t, t + test));
    const solMove = compound(solR.slice(t, t + test));
    const hedged = raw - b * solMove;
    const row = { startBar: t, raw, hedged, solMove, beta: b };
    if (!worst || raw < worst.raw) worst = row;
    if (!best || raw > best.raw) best = row;
  }

  // Hedge size from the last 30 days, the same fit length the grade and the study test.
  const recent = (x) => x.slice(-fit);
  const bagBeta30 = S.beta(recent(bag), recent(solR));
  const hiddenSol = items.filter((a) => !a.isSol).reduce((s, a) => s + a.value * S.beta(recent(a.r), recent(solR)), 0);
  const target = Math.max(0, bagBeta30 * total);
  const swapUsd = Math.min(target, Math.max(0, solSwappable - SOL_FEE_RESERVE * solPrice));
  return {
    total, bagBeta, bagBeta30, justSol, maxRemovable: 1 - Math.sqrt(Math.max(0, 1 - justSol)), perAsset, folds, grade, worst, best,
    effectiveBets: S.effectiveBets(series, w), positions: items.length,
    exposure: { solDirect, hiddenSol, target },
    hedge: { targetUsd: target, swapUsd, perpUsd: Math.max(0, target - swapUsd) },
    bagVol: S.std(bag) * Math.sqrt(BARS_PER_DAY * 365),
  };
}

const memo = new Map(); // per-isolate cache of pool + candles per mint (10 minutes)
// Cached calls still list their sources: the log entries are stored with the value and replayed on a hit.
async function cached(key, fn, log) {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.t < 600e3) { hit.calls.forEach((c) => log.add(c.label, c.url)); return hit.v; }
  const sub = D.makeLog();
  const v = await fn(sub);
  sub.calls.forEach((c) => log.add(c.label, c.url));
  memo.set(key, { t: Date.now(), v, calls: sub.calls });
  return v;
}

export async function analyzeWallet(env, wallet, { now = Date.now() } = {}) {
  if (!D.isAddress(wallet)) throw new D.DataError('That is not a Solana address.');
  const log = D.makeLog();
  const amounts = await D.getHoldings(env, wallet);
  log.add('wallet balances (Solana RPC getBalance, getTokenAccountsByOwner)', 'solana-rpc');
  // Price at most MAX_PRICED mints (biggest balances first is unknown before pricing, so SOL, stables and
  // the first mints returned): keeps a call under the host's subrequest limit for wallets with thousands of tokens.
  const allMints = [...amounts.keys()];
  const mints = allMints.slice(0, MAX_PRICED);
  const info = await D.getTokens(env, mints, log);
  const unpriced = allMints.length - mints.length;
  const solPrice = info.get(D.SOL_MINT)?.price;
  if (!solPrice) throw new D.DataError('No SOL price from CoinGecko right now, try again in a minute.');

  let stable = 0, solDirect = 0;
  const coins = [], ungraded = [];
  for (const mint of mints) {
    const amt = amounts.get(mint);
    const t = info.get(mint);
    const value = t?.price != null ? amt * t.price : null;
    if (D.STABLE.has(mint)) { stable += value || 0; continue; }
    if (D.SOL_LIKE.has(mint)) { solDirect += value || 0; continue; }
    const row = { mint, symbol: t?.symbol || mint.slice(0, 4) + '...', name: t?.name || null, image: t?.image || null, amount: amt, value };
    if (value == null) { ungraded.push({ ...row, reason: 'no CoinGecko price' }); continue; }
    if (value < DUST_USD) continue;
    if ((t.volume24h || 0) < MIN_VOLUME_USD) { ungraded.push({ ...row, spam: true, reason: 'under $1k traded in 24h (possible spam or airdrop)' }); continue; }
    if ((t.reserveUsd || 0) < MIN_POOL_USD) { ungraded.push({ ...row, reason: `under $${MIN_POOL_USD / 1000}k of pool liquidity` }); continue; }
    coins.push(row);
  }
  coins.sort((a, b) => b.value - a.value);
  const candidates = coins.slice(0, MAX_GRADED);
  for (const c of coins.slice(MAX_GRADED)) ungraded.push({ ...c, reason: 'outside the top 10 holdings' });

  const solSeries = await cached('sol', (l) => D.ohlcv4h(env, D.SOL_POOL, D.SOL_MINT, l, OHLCV_LIMIT), log);
  if (!solSeries?.length) { memo.delete('sol'); throw new D.DataError('No SOL price history from CoinGecko right now, try again in a minute.'); }
  const lastT = solSeries[solSeries.length - 1][0];
  const fullGrid = solSeries.map((r) => r[0]).filter((t) => t > lastT - WINDOW_DAYS * 86400);

  const graded = [];
  await Promise.all(candidates.map(async (c) => {
    try {
      const pool = await cached('pool:' + c.mint, (l) => D.topPool(env, c.mint, l), log);
      if (!pool) return ungraded.push({ ...c, reason: 'no pool on CoinGecko' });
      if (pool.reserveUsd < MIN_POOL_USD) return ungraded.push({ ...c, pool, reason: `pool liquidity under $${MIN_POOL_USD / 1000}k` });
      if (!(pool.volume24h > 0)) return ungraded.push({ ...c, pool, reason: 'its deepest pool had no trades in 24h' });
      const series = await cached('ohlcv:' + pool.address + c.mint, (l) => D.ohlcv4h(env, pool.address, c.mint, l, OHLCV_LIMIT), log);
      graded.push({ ...c, pool, series });
    } catch (e) {
      ungraded.push({ ...c, reason: 'data call failed' });
    }
  }));

  // Shared window: the last 90 days, shortened to the youngest graded coin but never under 60 days.
  let start = fullGrid[0];
  const keep = [];
  for (const g of graded) {
    const first = g.series.length ? g.series[0][0] : Infinity;
    const days = (lastT - Math.max(first, fullGrid[0])) / 86400;
    if (days < MIN_DAYS) { ungraded.push({ ...g, series: undefined, reason: `under ${MIN_DAYS} days of price history` }); continue; }
    keep.push(g);
    start = Math.max(start, first);
  }
  const grid = fullGrid.filter((t) => t >= start);
  const assets = [];
  for (const g of keep) {
    const { px, gaps } = onGrid(grid, g.series);
    const gapShare = gaps / grid.length;
    if (px[0] == null || gapShare > MAX_GAP_SHARE) { ungraded.push({ ...g, series: undefined, reason: 'too few trades to measure' }); continue; }
    assets.push({ key: g.mint, value: g.value, px, gapShare, g });
  }
  const sol = onGrid(grid, solSeries).px;

  const base = {
    wallet, asOf: new Date(now).toISOString(), solPrice, stableUsd: stable, solDirectUsd: solDirect,
    window: { days: Math.round((grid[grid.length - 1] - grid[0]) / 86400), bars: grid.length, from: new Date(grid[0] * 1000).toISOString(), to: new Date(grid[grid.length - 1] * 1000).toISOString() },
    ungraded: ungraded.map(({ series, ...u }) => u).sort((a, b) => (b.value || 0) - (a.value || 0)).slice(0, 50),
    ungradedCount: ungraded.length + unpriced,
    ungradedUsd: ungraded.filter((u) => !u.spam).reduce((s, u) => s + (u.value || 0), 0),
    spamCount: ungraded.filter((u) => u.spam).length,
    spamUsd: ungraded.filter((u) => u.spam).reduce((s, u) => s + (u.value || 0), 0),
    unpricedCount: unpriced,
    partial: ungraded.some((u) => u.reason === 'data call failed'),
    funding: await D.solFunding(log).catch(() => null),
    sources: dedupe(log.calls),
  };
  if (!assets.length && solDirect < DUST_USD) return { ...base, empty: true };

  const solNativeUsd = (amounts.native || 0) * solPrice;
  const res = analyzeSeries({ assets, sol, solDirect, solPrice, solSwappable: solNativeUsd });
  res.solNativeUsd = solNativeUsd;
  res.coverage = res.total / (res.total + base.ungradedUsd);
  const byKey = new Map(assets.map((a) => [a.key, a]));
  const holdings = res.perAsset.map((p) => {
    if (p.key === 'SOL') return { ...p, mint: D.SOL_MINT, symbol: 'SOL', name: 'Solana (incl. staked SOL)', value: solDirect, isSol: true };
    const a = byKey.get(p.key);
    return { ...p, mint: a.g.mint, symbol: a.g.symbol, name: a.g.name, image: a.g.image, value: a.g.value, pool: a.g.pool, gapShare: a.gapShare };
  }).sort((x, y) => y.value - x.value);
  // Return i belongs to bar i + 1 of the grid; read dates from the grid itself, not from arithmetic.
  const at = (i) => new Date(grid[Math.min(i, grid.length - 1)] * 1000).toISOString();
  const when = (row) => row && { ...row, from: at(row.startBar + 1), to: at(row.startBar + TEST_DAYS * BARS_PER_DAY) };
  return {
    ...base, ...res, holdings, perAsset: undefined, worst: when(res.worst), best: when(res.best),
    folds: res.folds.map((f) => ({ ...f, from: at(f.start + 1) })),
  };
}

function dedupe(calls) {
  const seen = new Set();
  return calls.filter((c) => (seen.has(c.label + c.url) ? false : seen.add(c.label + c.url)));
}
