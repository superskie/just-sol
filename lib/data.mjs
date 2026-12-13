// Data access: Solana RPC (wallet balances), CoinGecko Pro onchain API (token info, pools, OHLCV),
// Hyperliquid info API (SOL perp funding). All functions take an `env` with COINGECKO_API_KEY and
// optional SOLANA_RPC_URL, so they run unchanged in Node and in a Cloudflare Pages Function.

export const SOL_MINT = 'So11111111111111111111111111111111111111112';
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const SOL_POOL = '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2'; // Raydium SOL/USDC

// Liquid staking tokens move with SOL: counted as SOL exposure, not graded.
export const SOL_LIKE = new Set([
  SOL_MINT,
  'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So', // mSOL
  'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', // JitoSOL
  'bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1', // bSOL
  'jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v', // JupSOL
  '5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm', // INF
]);

export const STABLE = new Set([
  USDC_MINT,
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
  '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo', // PYUSD
  'USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA', // USDS
  'USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB', // USD1
  '2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH', // USDG
]);

const CG = 'https://pro-api.coingecko.com/api/v3/onchain';
const TOKEN_PROGRAMS = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'];

export class DataError extends Error {}

async function getJson(url, init = {}, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(8000), ...init });
      if (r.status === 429 || r.status >= 500) { last = new DataError(r.status === 429 && url.includes('coingecko') ? 'CoinGecko is rate-limiting, try again in a minute.' : `${r.status} from ${new URL(url).host}`); await sleep(800 * (i + 1)); continue; }
      if (!r.ok) throw new DataError(`${r.status} from ${new URL(url).host}`);
      return await r.json();
    } catch (e) {
      last = e;
      if (e instanceof DataError && !/^(429|5\d\d)|rate-limiting/.test(e.message)) throw e;
      await sleep(800 * (i + 1));
    }
  }
  throw last;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The calls behind every number, so the page can show its sources (no key in the list).
export function makeLog() {
  const calls = [];
  return { calls, add: (label, url) => calls.push({ label, url: url.replace(/x_cg_pro_api_key=[^&]+/, '') }) };
}

function cg(env, log, label, path) {
  const url = CG + path;
  log?.add(label, url);
  return getJson(url, { headers: { 'x-cg-pro-api-key': env.COINGECKO_API_KEY, accept: 'application/json' } });
}

export async function rpc(env, method, params) {
  // SOLANA_RPC_URL may be a full URL or a bare Helius API key.
  const own = (env.SOLANA_RPC_URL || '').trim();
  const ownUrl = !own ? '' : /^https?:\/\//.test(own) ? own : `https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(own)}`;
  const urls = [ownUrl, 'https://solana-rpc.publicnode.com', 'https://api.mainnet-beta.solana.com'].filter(Boolean);
  let last;
  for (const url of urls) {
    try {
      const d = await getJson(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }, 2);
      if (d.error) throw new DataError(d.error.message || 'rpc error');
      return d.result;
    } catch (e) { last = e; }
  }
  throw last;
}

export function isAddress(s) {
  return typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
}

// Native SOL plus every SPL and Token-2022 balance above zero, summed per mint. Wrapped SOL is summed into
// the SOL mint; `native` is the native balance alone (what a swap can spend).
export async function getHoldings(env, wallet) {
  try { return await readHoldings(env, wallet); } catch (e) {
    throw new DataError(e?.name === 'TimeoutError' || /timeout|aborted/i.test(String(e?.message))
      ? 'This account holds too many tokens to read quickly; try a personal wallet.'
      : 'Could not read the wallet from Solana RPC right now, try again in a minute.');
  }
}

async function readHoldings(env, wallet) {
  const lamports = (await rpc(env, 'getBalance', [wallet, { commitment: 'confirmed' }])).value;
  const amounts = new Map([[SOL_MINT, lamports / 1e9]]);
  amounts.native = lamports / 1e9;
  for (const programId of TOKEN_PROGRAMS) {
    const res = await rpc(env, 'getTokenAccountsByOwner', [wallet, { programId }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
    for (const acc of res.value) {
      const info = acc.account.data.parsed.info;
      const ui = Number(info.tokenAmount.uiAmountString);
      if (ui > 0) amounts.set(info.mint, (amounts.get(info.mint) || 0) + ui);
    }
  }
  return amounts;
}

// Token info (symbol, name, image, USD price) for up to 30 mints per call.
export async function getTokens(env, mints, log) {
  const out = new Map();
  for (let i = 0; i < mints.length; i += 30) {
    const chunk = mints.slice(i, i + 30);
    const d = await cg(env, log, 'token info and prices', `/networks/solana/tokens/multi/${chunk.join(',')}`);
    for (const t of d.data || []) {
      const a = t.attributes;
      out.set(a.address, {
        mint: a.address, symbol: a.symbol, name: a.name,
        image: a.image_url && a.image_url !== 'missing.png' ? a.image_url : null,
        price: a.price_usd == null ? null : Number(a.price_usd),
        volume24h: Number(a.volume_usd?.h24 || 0), reserveUsd: Number(a.total_reserve_in_usd || 0),
        cgId: a.coingecko_coin_id || null,
      });
    }
  }
  return out;
}

// Deepest pool for a token (by reserve in USD).
export async function topPool(env, mint, log) {
  const d = await cg(env, log, 'pools for a token', `/networks/solana/tokens/${mint}/pools?page=1`);
  let best = null;
  for (const p of d.data || []) {
    const r = Number(p.attributes.reserve_in_usd || 0);
    if (!best || r > best.reserveUsd) best = { address: p.attributes.address, name: p.attributes.name, reserveUsd: r, volume24h: Number(p.attributes.volume_usd?.h24 || 0) };
  }
  return best;
}

// 4-hour closes in USD for `mint` in `pool`, oldest first: [[unixSeconds, close], ...].
export async function ohlcv4h(env, pool, mint, log, limit = 1000) {
  const d = await cg(env, log, '4h OHLCV', `/networks/solana/pools/${pool}/ohlcv/hour?aggregate=4&limit=${limit}&currency=usd&token=${mint}`);
  const list = d.data?.attributes?.ohlcv_list || [];
  return list.map((r) => [Number(r[0]), Number(r[4])]).filter((r) => r[1] > 0).sort((a, b) => a[0] - b[0]);
}

// SOL perp funding on Hyperliquid over the last 30 days. Positive rate = longs pay shorts.
export async function solFunding(log) {
  const url = 'https://api.hyperliquid.xyz/info';
  log?.add('SOL perp funding (Hyperliquid)', url);
  // The endpoint returns at most 500 hourly rows per call, so page forward from the start time.
  const rows = [];
  let start = Date.now() - 30 * 86400e3;
  for (let i = 0; i < 3; i++) {
    const page = await getJson(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'fundingHistory', coin: 'SOL', startTime: start }) });
    if (!Array.isArray(page) || !page.length) break;
    rows.push(...page);
    if (page.length < 500) break;
    start = page[page.length - 1].time + 1;
  }
  if (!rows.length) return null;
  const sum30d = rows.reduce((a, r) => a + Number(r.fundingRate), 0);
  return { sum30d, lastHourly: Number(rows[rows.length - 1].fundingRate), hours: rows.length };
}
