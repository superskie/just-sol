// Census + calibration study behind the Proof page. Writes public/data/census.json and public/data/proof.json.
// 1) Census: every Solana memecoin in CoinGecko's solana-meme-coins category (mcap >= $3M, 24h volume >= $50k,
//    a pool with >= $20k liquidity and >= 60 days of 4h candles): beta and R2 to SOL over the last 90 days, and
//    whether it has a Hyperliquid perp.
// 2) Calibration: random wallets built from those coins. Grade each one at a cutoff date using only the 90 days
//    before it (the same grade the app shows), then measure what a SOL hedge sized on the 30 days before the
//    cutoff actually removed over the next 30 days. Do the bands order correctly?
// Usage: ENV_FILE=../longtail-research/.env node scripts/study.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import * as D from '../lib/data.mjs';
import * as S from '../lib/stats.mjs';
import { onGrid, BARS_PER_DAY, FIT_DAYS, TEST_DAYS } from '../lib/analyze.mjs';

const KEY = readFileSync(process.env.ENV_FILE || '.env', 'utf8').match(/COINGECKO_API_KEY=(.*)/)[1].trim();
const env = { COINGECKO_API_KEY: KEY };
const log = D.makeLog();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function cgApi(path) {
  const r = await fetch('https://pro-api.coingecko.com/api/v3' + path, { headers: { 'x-cg-pro-api-key': KEY } });
  if (!r.ok) throw new Error(r.status + ' ' + path);
  return r.json();
}

// Universe from the category, with mints from the coin detail platforms field.
const coins = [];
for (let page = 1; page <= 4; page++) {
  const rows = await cgApi(`/coins/markets?vs_currency=usd&category=solana-meme-coins&per_page=250&page=${page}`);
  coins.push(...rows);
  if (rows.length < 250) break;
}
const band = coins.filter((c) => (c.market_cap || 0) >= 3e6 && (c.total_volume || 0) >= 5e4);
console.error('category', coins.length, 'in band', band.length);

const perpRes = await fetch('https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'meta' }) }).then((r) => r.json());
const perps = new Set(perpRes.universe.map((u) => u.name.toUpperCase()));
const hasPerp = (sym) => { const s = sym.toUpperCase().replace(/^\$/, ''); return perps.has(s) || perps.has('K' + s); };

const solSeries = await D.ohlcv4h(env, D.SOL_POOL, D.SOL_MINT, log);
const grid = solSeries.map((r) => r[0]);
const solPx = onGrid(grid, solSeries).px;

const tokens = [];
for (const c of band) {
  try {
    const det = await cgApi(`/coins/${c.id}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`);
    const mint = det.platforms?.solana;
    if (!mint) continue;
    const pool = await D.topPool(env, mint, log);
    if (!pool || pool.reserveUsd < 20000) continue;
    const series = await D.ohlcv4h(env, pool.address, mint, log);
    const { px, gaps, first } = onGrid(grid, series);
    if (first == null) continue;
    tokens.push({ id: c.id, sym: c.symbol.toUpperCase(), name: c.name, mint, mcap: c.market_cap, perp: hasPerp(c.symbol), pool: pool.address, poolUsd: pool.reserveUsd, px, gaps, firstIdx: px.findIndex((p) => p != null) });
    await sleep(120);
  } catch (e) { console.error('skip', c.id, e.message); }
}
console.error('tokens with candles', tokens.length, 'grid bars', grid.length);

// Census over the last 90 days.
const W = 90 * BARS_PER_DAY;
const last = grid.length - 1;
const census = [];
for (const t of tokens) {
  const from = last - W;
  if (t.firstIdx > from) continue;
  const px = t.px.slice(from), sol = solPx.slice(from);
  const gapShare = px.slice(1).filter((p, i) => p === px[i]).length / px.length;
  if (gapShare > 0.35) continue;
  const r = S.returns(px), sr = S.returns(sol);
  census.push({ sym: t.sym, name: t.name, mint: t.mint, mcap: Math.round(t.mcap), perp: t.perp, beta: +S.beta(r, sr).toFixed(3), r2: +S.r2(r, sr).toFixed(3), vol: +(S.std(r) * Math.sqrt(BARS_PER_DAY * 365)).toFixed(3) });
}
census.sort((a, b) => b.mcap - a.mcap);
const noPerp = census.filter((c) => !c.perp);
const summary = {
  coins: census.length, noPerp: noPerp.length,
  medianR2: +S.median(census.map((c) => c.r2)).toFixed(3),
  medianR2NoPerp: noPerp.length ? +S.median(noPerp.map((c) => c.r2)).toFixed(3) : null,
  medianBeta: +S.median(census.map((c) => c.beta)).toFixed(3),
  window: { from: new Date(grid[last - W] * 1000).toISOString(), to: new Date(grid[last] * 1000).toISOString() },
};

// Calibration with random wallets.
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
const rand = rng(20261212);
const fit = FIT_DAYS * BARS_PER_DAY, test = TEST_DAYS * BARS_PER_DAY, H = 30 * BARS_PER_DAY;
const cutoffs = [];
for (let c = last - H; c - W >= 0 && cutoffs.length < 3; c -= 15 * BARS_PER_DAY) cutoffs.push(c);
const rows = [];
// Same coin filter as the app: history over the whole window and at most 35% of 4h bars without a trade.
const gapShareAt = (t, c) => { const px = t.px.slice(c - W, c + 1); let g = 0; for (let i = 1; i < px.length; i++) if (px[i] === px[i - 1]) g++; return g / px.length; };
const eligibleAt = (c) => tokens.filter((t) => t.firstIdx <= c - W && gapShareAt(t, c) <= 0.35);
for (const cut of cutoffs) {
  const pool = eligibleAt(cut);
  for (let k = 0; k < 400; k++) {
    const n = 2 + Math.floor(rand() * 7);
    const pick = [];
    while (pick.length < Math.min(n, pool.length)) { const t = pool[Math.floor(rand() * pool.length)]; if (!pick.includes(t)) pick.push(t); }
    let w = pick.map(() => (-Math.log(rand() + 1e-9)) ** 1.5); // skewed weights, like real wallets
    const solShare = rand() < 0.5 ? 0 : rand() * 0.6;
    const sw = w.reduce((a, b) => a + b, 0);
    w = w.map((x) => (x / sw) * (1 - solShare));
    const seriesAll = pick.map((t) => S.returns(t.px.slice(cut - W, cut + H + 1)));
    const solR = S.returns(solPx.slice(cut - W, cut + H + 1));
    if (solShare > 0) { seriesAll.push(solR); w.push(solShare); }
    const bag = S.basket(seriesAll, w);
    const pre = bag.slice(0, W), preSol = solR.slice(0, W);
    const folds = S.walkForward(pre, preSol, fit, test);
    const g = S.grade(folds), g2 = S.grade(folds, { demote: true });
    const b = S.beta(pre.slice(-fit), preSol.slice(-fit));
    const realized = S.volReduction(bag.slice(W), solR.slice(W), b);
    rows.push({ cut, band: g.band.key, band2: g2.band.key, score: g.score, realized, n: pick.length, sol: solShare > 0 });
  }
}
const bandTable = (subset) => S.BANDS.map((b) => {
  const rs = subset.filter((r) => r.band === b.key).map((r) => r.realized);
  return {
    key: b.key, label: b.label, wallets: rs.length,
    medianRealized: rs.length ? +S.median(rs).toFixed(3) : null,
    p25Realized: rs.length ? +S.quantile(rs, 0.25).toFixed(3) : null,
    shareWorse: rs.length ? +(rs.filter((x) => x < 0).length / rs.length).toFixed(3) : null,
    shareAtLeastBandMin: rs.length && b.min > -Infinity ? +(rs.filter((x) => x >= b.min).length / rs.length).toFixed(3) : null,
  };
});
const bands = bandTable(rows);
const bandsNoSol = bandTable(rows.filter((r) => !r.sol));
const alt = S.BANDS.map((b) => { const rs = rows.filter((r) => r.band2 === b.key).map((r) => r.realized); return { key: b.key, n: rs.length, med: rs.length ? +S.median(rs).toFixed(3) : null, p25: rs.length ? +S.quantile(rs, 0.25).toFixed(3) : null }; });
const proof = {
  generatedAt: new Date().toISOString(), method: {
    wallets: rows.length, cutoffs: cutoffs.map((c) => new Date(grid[c] * 1000).toISOString()),
    gradedOn: '90 days of 4h candles before the cutoff (walk-forward: fit 30 days, test 7, rolled weekly)',
    hedge: 'beta fitted on the 30 days before the cutoff, held fixed for the next 30 days',
    walletShape: '2-8 coins with skewed weights, half of them also holding 0-60% in SOL', coins: tokens.length,
    overlap: 'Three cutoffs 15 days apart on the same coin list: the 30-day outcome windows overlap and the wallets share coins, so the 1,200 results are far from 1,200 independent tests.',
  },
  bands,
  bandsNoSol,
  droppedDemotionRule: alt,
  overall: { medianRealized: +S.median(rows.map((r) => r.realized)).toFixed(3), shareWorse: +(rows.filter((r) => r.realized < 0).length / rows.length).toFixed(3) },
  scoreVsRealizedCorr: +Math.sqrt(S.r2(rows.map((r) => r.realized), rows.map((r) => r.score ?? 0))).toFixed(3),
  survivorship: 'Only coins alive and listed today are in the sample. Coins that died or rugged are missing, and a SOL short never protects against those.',
};
mkdirSync('public/data', { recursive: true });
writeFileSync('public/data/census.json', JSON.stringify({ generatedAt: proof.generatedAt, summary, coins: census }, null, 1));
writeFileSync('public/data/proof.json', JSON.stringify(proof, null, 1));

console.log(JSON.stringify({ summary, bands, overall: proof.overall, corr: proof.scoreVsRealizedCorr, cutoffs: proof.method.cutoffs }, null, 1));
