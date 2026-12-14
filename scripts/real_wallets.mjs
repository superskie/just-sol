// The costume census: the same analysis the app runs, on real wallets instead of random ones.
// Sample: the unlabeled top-40 holders (CoinGecko top_holders) of each coin in public/data/census.json.
// These are large holders, not typical users, and the holdings are today's snapshot, so this is a census
// of what large holders hold now, not a forward test. Writes public/data/wallets.json and nothing else.
//
// Usage: node scripts/real_wallets.mjs      (COINGECKO_API_KEY and optional SOLANA_RPC_URL from .env or ENV_FILE)
// Every API response is cached on disk for the day (system temp dir), so a rerun after a crash costs no new calls.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as D from '../lib/data.mjs';
import * as S from '../lib/stats.mjs';
import { analyzeWallet, analyzeSeries, onGrid, OHLCV_LIMIT, MAX_PRICED } from '../lib/analyze.mjs';

const HOLDERS = 40;            // the endpoint's maximum on Solana
const MIN_COIN_USD = 100;      // a census coin counts as held from this value up
const MIN_MEMECOINS = 3;       // census coins held (pre-filter) and graded coins (final filter)
const MIN_COVERAGE = 0.3;      // the app's own rule (public/app.js)
const MAX_TOTAL_USD = 25e6;    // above this the account is more likely a treasury, desk or custodian than a holder
const CG_BUDGET = 2900;        // hard stop for CoinGecko calls, cached calls are free
const CG_GAP_MS = 260, RPC_GAP_MS = 300; // public RPC is tight on getTokenAccountsByOwner
const SYSTEM_PROGRAM = '11111111111111111111111111111111';

const env = { ...process.env };
const envFile = process.env.ENV_FILE || '.env';
if (existsSync(envFile)) for (const line of readFileSync(envFile, 'utf8').split('\n')) {
  const i = line.indexOf('=');
  if (i > 0 && !line.startsWith('#')) env[line.slice(0, i).trim()] ??= line.slice(i + 1).trim();
}
if (!env.COINGECKO_API_KEY) { console.error('COINGECKO_API_KEY is missing (.env or ENV_FILE).'); process.exit(1); }
const paidRpc = Boolean((env.SOLANA_RPC_URL || '').trim());
// Without an own endpoint, go straight to api.mainnet-beta: the other public default refuses getTokenAccountsByOwner.
if (!paidRpc) env.SOLANA_RPC_URL = 'https://api.mainnet-beta.solana.com';

// One fetch wrapper for the whole run: disk cache, a call counter and a gap between calls per host kind.
const cacheDir = join(tmpdir(), 'just-sol-real-wallets-' + new Date().toISOString().slice(0, 10));
mkdirSync(cacheDir, { recursive: true });
const countFile = join(cacheDir, 'cg-calls.txt');
let cgCalls = existsSync(countFile) ? Number(readFileSync(countFile, 'utf8')) || 0 : 0;
let rpcCalls = 0;
const realFetch = globalThis.fetch;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lanes = { cg: Promise.resolve(), rpc: Promise.resolve() };
function inLane(kind, gap, fn) {
  const run = lanes[kind].then(fn);
  lanes[kind] = run.then(() => sleep(gap), () => sleep(gap));
  return run;
}
class BudgetError extends Error {}
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  const isCg = url.includes('coingecko.com');
  const kind = isCg ? 'cg' : 'rpc'; // Solana RPC and Hyperliquid share the slow lane
  const file = join(cacheDir, createHash('sha1').update(url.replace(/api-key=[^&]+/, '') + '|' + (url.includes('hyperliquid') ? 'funding' : init.body || '')).digest('hex') + '.json');
  if (existsSync(file)) return new Response(readFileSync(file, 'utf8'), { status: 200 });
  if (isCg && cgCalls >= CG_BUDGET) throw new BudgetError('CoinGecko call budget reached');
  return inLane(kind, isCg ? CG_GAP_MS : RPC_GAP_MS, async () => {
    if (existsSync(file)) return new Response(readFileSync(file, 'utf8'), { status: 200 });
    if (isCg) { cgCalls++; writeFileSync(countFile, String(cgCalls)); } else rpcCalls++;
    let r, text;
    for (let i = 0; ; i++) {
      r = await realFetch(url, { ...init, signal: AbortSignal.timeout(20000) });
      text = await r.text();
      if (r.status !== 429) break;
      if (isCg || i >= 8) { await sleep(isCg ? 20000 : 0); break; } // CoinGecko: back off, the caller retries
      await sleep(2500 * (i + 1)); // public RPC: wait inside the lane and ask again
    }
    if (r.ok && !(kind === 'rpc' && /"error"\s*:/.test(text.slice(0, 200)))) writeFileSync(file, text);
    return new Response(text, { status: r.status });
  });
};

const census = JSON.parse(readFileSync('public/data/census.json', 'utf8'));
const censusMints = new Map(census.coins.map((c) => [c.mint, c.sym]));
const noLog = { add() {} };
const dropped = new Map();
const drop = (reason, n = 1) => dropped.set(reason, (dropped.get(reason) || 0) + n);

// 1) Top holders of every census coin.
const cands = new Map();
let holderRows = 0, labelledRows = 0, coinsFailed = 0;
for (const c of census.coins) {
  try {
    const r = await fetch(`https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/${c.mint}/top_holders?holders=${HOLDERS}`, { headers: { 'x-cg-pro-api-key': env.COINGECKO_API_KEY } });
    if (!r.ok) throw new Error(String(r.status));
    for (const h of (await r.json()).data.attributes.holders) {
      holderRows++;
      if (h.label) { labelledRows++; continue; }
      const e = cands.get(h.address) || { address: h.address, topIn: [] };
      e.topIn.push(c.sym);
      cands.set(h.address, e);
    }
  } catch (e) { coinsFailed++; console.error('top_holders failed for', c.sym, e.message); }
}
console.error(`holder rows ${holderRows}, labelled ${labelledRows}, unique unlabeled ${cands.size}`);

// 2) Keep plain wallets: accounts owned by the System Program. Pools, vaults and contracts are owned by programs.
const addrs = [...cands.keys()];
const wallets = [];
for (let i = 0; i < addrs.length; i += 100) {
  const chunk = addrs.slice(i, i + 100);
  const res = await D.rpc(env, 'getMultipleAccounts', [chunk, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }]);
  res.value.forEach((acc, j) => {
    if (!acc) return drop('address holds no SOL and has no account on chain (typically a program-derived authority, not a signing wallet)');
    if (acc.owner !== SYSTEM_PROGRAM) return drop('program-owned account (pool, vault or contract), not a wallet');
    wallets.push(cands.get(chunk[j]));
  });
}
console.error(`plain wallets ${wallets.length}`);

// 3) Pre-filter without the heavy per-wallet read: look up each wallet's associated token account for every
// census coin (100 accounts per getMultipleAccounts call) and keep wallets with 3 or more census coins worth
// $100+. Balances parked in other token accounts are missed here, so a few multi-coin wallets may be undercounted.
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58d(str) {
  let v = 0n;
  for (const ch of str) v = v * 58n + BigInt(B58.indexOf(ch));
  const out = [];
  while (v > 0n) { out.unshift(Number(v & 255n)); v >>= 8n; }
  for (const ch of str) { if (ch === '1') out.unshift(0); else break; }
  return Buffer.from(out);
}
function b58e(buf) {
  let v = BigInt('0x' + (buf.toString('hex') || '0')), str = '';
  while (v > 0n) { str = B58[Number(v % 58n)] + str; v /= 58n; }
  for (const x of buf) { if (x === 0) str = '1' + str; else break; }
  return str;
}
const P = 2n ** 255n - 19n;
const powP = (b, e) => { let r = 1n; b %= P; while (e > 0n) { if (e & 1n) r = r * b % P; b = b * b % P; e >>= 1n; } return r; };
const ED_D = (P - 121665n) * powP(121666n, P - 2n) % P;
// Is this 32-byte value a point on ed25519? Program derived addresses must not be.
function onCurve(hash) {
  const le = Buffer.from(hash);
  le[31] &= 127;
  const y = BigInt('0x' + le.reverse().toString('hex'));
  if (y >= P) return false;
  const u = (y * y - 1n + P) % P, v = (ED_D * y % P * y + 1n) % P;
  const x2 = u * powP(v, P - 2n) % P;
  return x2 === 0n || powP(x2, (P - 1n) / 2n) === 1n;
}
const ATA_PROGRAM = b58d('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
function ata(owner, mint, program) {
  for (let bump = 255; bump >= 0; bump--) {
    const h = createHash('sha256').update(Buffer.concat([b58d(owner), b58d(program), b58d(mint), Buffer.from([bump]), ATA_PROGRAM, Buffer.from('ProgramDerivedAddress')])).digest();
    if (!onCurve(h)) return b58e(h);
  }
  return null;
}

const price = await D.getTokens(env, [...censusMints.keys()], noLog);
const mintList = [...censusMints.keys()];
const mintInfo = await D.rpc(env, 'getMultipleAccounts', [mintList, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }]);
const tokenProgram = new Map(mintList.map((m, j) => [m, mintInfo.value[j]?.owner]));
const lookups = [];
for (const w of wallets) { w.memeUsd = new Map(); for (const m of mintList) lookups.push({ w, m, a: ata(w.address, m, tokenProgram.get(m)) }); }
for (let i = 0; i < lookups.length; i += 100) {
  const chunk = lookups.slice(i, i + 100);
  const res = await D.rpc(env, 'getMultipleAccounts', [chunk.map((x) => x.a), { encoding: 'jsonParsed' }]);
  res.value.forEach((acc, j) => {
    const info = acc?.data?.parsed?.info;
    if (!info || info.owner !== chunk[j].w.address || info.mint !== chunk[j].m) return;
    chunk[j].w.memeUsd.set(chunk[j].m, Number(info.tokenAmount.uiAmountString) * (price.get(chunk[j].m)?.price || 0));
  });
  if ((i / 100) % 40 === 0) console.error(`token accounts ${i}/${lookups.length}, rpc calls ${rpcCalls}`);
}
const memeHist = {};
const todo = [];
for (const w of wallets) {
  const memes = [...w.memeUsd.values()].filter((v) => v >= MIN_COIN_USD).length;
  memeHist[memes] = (memeHist[memes] || 0) + 1;
  if (memes < MIN_MEMECOINS) { drop(`holds under ${MIN_MEMECOINS} census memecoins worth $${MIN_COIN_USD} or more`); continue; }
  todo.push(w);
}
console.error(`to analyze ${todo.length}, memecoins held histogram ${JSON.stringify(memeHist)}`);

// 4) The app's analysis on each, plus the same math on the coins alone (SOL held directly left out).
async function coinsOnly(r) {
  const solSeries = await D.ohlcv4h(env, D.SOL_POOL, D.SOL_MINT, noLog, OHLCV_LIMIT);
  const from = Date.parse(r.window.from) / 1000, to = Date.parse(r.window.to) / 1000;
  const grid = solSeries.map((x) => x[0]).filter((t) => t >= from && t <= to);
  const assets = [];
  for (const h of r.holdings) {
    if (h.isSol) continue;
    const series = await D.ohlcv4h(env, h.pool.address, h.mint, noLog, OHLCV_LIMIT);
    assets.push({ key: h.mint, value: h.value, px: onGrid(grid, series).px });
  }
  const sol = onGrid(grid, solSeries).px;
  const check = analyzeSeries({ assets, sol, solDirect: r.solDirectUsd, solPrice: r.solPrice });
  if (Math.abs(check.justSol - r.justSol) > 1e-6) throw new Error('rebuilt series do not match the app result');
  return analyzeSeries({ assets, sol, solDirect: 0, solPrice: r.solPrice });
}

const rows = [];
let notReached = 0;
for (const [i, w] of todo.entries()) {
  if (cgCalls >= CG_BUDGET) { notReached = todo.length - i; break; }
  let r;
  try {
    const amounts = await D.getHoldings(env, w.address); // cached, analyzeWallet reads the same response
    if (amounts.size > MAX_PRICED) { drop(`holds more than ${MAX_PRICED} tokens (the app prices only the first ${MAX_PRICED})`); continue; }
  } catch (e) { drop('wallet could not be read from Solana RPC'); continue; }
  try { r = await analyzeWallet(env, w.address); } catch (e) {
    if (cgCalls >= CG_BUDGET) { notReached = todo.length - i; break; }
    drop('analysis failed (data call error)'); continue;
  }
  if (r.partial) { drop('analysis failed (data call error)'); continue; }
  if (r.empty) { drop('no coin passed the app\'s checks (price, $20k pool, 60 days of candles)'); continue; }
  const coins = r.holdings.filter((h) => !h.isSol);
  if (r.coverage < MIN_COVERAGE) { drop(`graded value under ${MIN_COVERAGE * 100}% of the wallet (the app shows no grade)`); continue; }
  if (coins.length < MIN_MEMECOINS) { drop(`under ${MIN_MEMECOINS} coins passed the app's checks`); continue; }
  if (r.total > MAX_TOTAL_USD) { drop(`graded value above $${MAX_TOTAL_USD / 1e6}M (treasury, desk or custodian size)`); continue; }
  let co;
  try { co = await coinsOnly(r); } catch (e) { drop('coins-only rebuild failed'); console.error(w.address, e.message); continue; }
  const f = (x, d = 4) => (x == null || !isFinite(x) ? null : +x.toFixed(d));
  rows.push({
    wallet: w.address, topHolderOf: w.topIn, total: Math.round(r.total), coinsUsd: Math.round(co.total), solDirectUsd: Math.round(r.solDirectUsd),
    coins: coins.length, memecoins: coins.filter((h) => censusMints.has(h.mint)).length, positions: r.positions,
    top: coins.slice(0, 3).map((h) => h.symbol), coverage: f(r.coverage, 3), windowDays: r.window.days,
    justSol: f(r.justSol), effectiveBets: f(r.effectiveBets, 2), band: r.grade.band.key, score: f(r.grade.score),
    coinsOnly: { justSol: f(co.justSol), effectiveBets: f(co.effectiveBets, 2), band: co.grade.band.key, score: f(co.grade.score), beta30: f(co.bagBeta30, 3) },
  });
  if (i % 20 === 0) console.error(`analyzed ${i}/${todo.length}, kept ${rows.length}, CoinGecko calls ${cgCalls}`);
}
if (notReached) drop('not analyzed: CoinGecko call budget reached', notReached);
rows.sort((a, b) => b.total - a.total);

// 5) Summary. The headline numbers are the coins-only ones: the "costume" claim is about the coins.
const n = rows.length;
const count = (fn) => rows.filter(fn).length;
const med = (fn, d = 3) => (n ? +S.median(rows.map(fn)).toFixed(d) : null);
const bandCount = (get) => Object.fromEntries(S.BANDS.map((b) => [b.key, count((r) => get(r) === b.key)]));
const out = {
  generatedAt: new Date().toISOString(),
  method: {
    sample: `Unlabeled top-${HOLDERS} holders (CoinGecko top_holders) of the ${census.coins.length} coins in census.json: large holders, not typical users.`,
    snapshot: 'Holdings as of the run time, measured on the last 90 days of 4-hour candles with the app\'s own analysis (lib/analyze.mjs). A census of today\'s bags, not a forward test.',
    headline: 'coinsOnly: the same math with SOL held directly left out, so the number describes the coins alone.',
    filters: { minCensusCoinsHeld: MIN_MEMECOINS, minCoinUsd: MIN_COIN_USD, minGradedCoins: MIN_MEMECOINS, minCoverage: MIN_COVERAGE, maxTotalUsd: MAX_TOTAL_USD, maxTokens: MAX_PRICED },
    rpc: paidRpc ? 'own RPC endpoint' : 'public Solana RPC',
  },
  funnel: {
    censusCoins: census.coins.length, coinsWithHolderData: census.coins.length - coinsFailed, holderRows, labelledRows,
    uniqueUnlabeled: cands.size, plainWallets: wallets.length, withEnoughMemecoins: todo.length, kept: n,
    memecoinsHeldHistogram: memeHist,
  },
  dropped: [{ reason: 'labelled by CoinGecko (exchange, protocol or known entity), holder rows', count: labelledRows }, ...[...dropped].map(([reason, count]) => ({ reason, count }))],
  calls: { coingecko: cgCalls, coingeckoBudget: CG_BUDGET },
  summary: {
    wallets: n,
    medianCoins: med((r) => r.coins, 1), medianBetsCoinsOnly: med((r) => r.coinsOnly.effectiveBets, 2), medianBetsWithSol: med((r) => r.effectiveBets, 2),
    under2BetsCoinsOnly: count((r) => r.coinsOnly.effectiveBets < 2), under2BetsWithSol: count((r) => r.effectiveBets < 2),
    medianJustSolCoinsOnly: med((r) => r.coinsOnly.justSol), medianJustSolWithSol: med((r) => r.justSol),
    halfOrMoreJustSolCoinsOnly: count((r) => r.coinsOnly.justSol >= 0.5), halfOrMoreJustSolWithSol: count((r) => r.justSol >= 0.5),
    bandsCoinsOnly: bandCount((r) => r.coinsOnly.band), bandsWithSol: bandCount((r) => r.band),
    holdSolDirectly: count((r) => r.solDirectUsd >= 1),
  },
  wallets: rows,
};
writeFileSync('public/data/wallets.json', JSON.stringify(out, null, 1));
console.error(JSON.stringify({ funnel: out.funnel, dropped: out.dropped, calls: out.calls, summary: out.summary }, null, 1));
