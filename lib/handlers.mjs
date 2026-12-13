// Request handlers shared by the Cloudflare Pages Functions (functions/) and the local server (server.mjs).
import { analyzeWallet } from './analyze.mjs';
import { DataError, isAddress, rpc, SOL_MINT, USDC_MINT } from './data.mjs';

const SOLANA_MAINNET = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
export const ACTION_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Content-Encoding, Accept-Encoding',
  'Access-Control-Expose-Headers': 'X-Action-Version, X-Blockchain-Ids',
  'X-Action-Version': '2.4',
  'X-Blockchain-Ids': SOLANA_MAINNET,
};

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

export async function handleAnalyze(request, env) {
  const url = new URL(request.url);
  const wallet = (url.searchParams.get('wallet') || '').trim();
  if (!isAddress(wallet)) return json({ error: 'Paste a Solana wallet address.' }, 400);
  if (!env.COINGECKO_API_KEY) return json({ error: 'Server is missing COINGECKO_API_KEY.' }, 500);
  try {
    const result = await analyzeWallet(env, wallet);
    // A result built on a failed data call is not cached, so "Re-run it live" really refetches.
    return json(result, 200, { 'cache-control': result.partial ? 'no-store' : 'public, max-age=600' });
  } catch (e) {
    const msg = e instanceof DataError ? e.message : 'Something failed while reading the data. Try again in a minute.';
    return json({ error: msg }, e instanceof DataError ? 502 : 500);
  }
}

// Solana Actions discovery file, served at /actions.json.
export function handleActionsJson() {
  return json({ rules: [{ pathPattern: '/hedge', apiPath: '/api/actions/hedge' }, { pathPattern: '/api/actions/**', apiPath: '/api/actions/**' }] }, 200, ACTION_HEADERS);
}

export const MAX_SWAP_USD = 25000;

function parseUsd(v) {
  const n = Number(String(v || '').replace(/[$,\s]/g, ''));
  return Number.isFinite(n) && n >= 1 ? n : null;
}

const fmtUsd = (n) => '$' + (Math.abs(n) < 100 ? (+n).toFixed(2).replace(/\.00$/, '') : Math.round(n).toLocaleString('en-US'));

/**
 * Solana Action "move SOL into USDC": GET describes it, POST returns an unsigned Jupiter swap
 * transaction (SOL to USDC) for the visitor's wallet to sign. Nothing is signed or sent here.
 */
export async function handleHedgeAction(request, env) {
  const url = new URL(request.url);
  if (request.method === 'OPTIONS') return new Response(null, { headers: ACTION_HEADERS });
  const usd = parseUsd(url.searchParams.get('usd'));
  const origin = url.origin;
  if (request.method === 'GET') {
    const href = (u) => `${origin}/api/actions/hedge?usd=${u}`;
    return json({
      type: 'action',
      icon: `${origin}/icon.png`,
      title: 'Just SOL? Cut your SOL exposure',
      description: usd
        ? `Swap ${fmtUsd(usd)} of SOL into USDC through Jupiter. Your memecoins stay untouched; the swap removes SOL exposure the wallet already carries. It does not protect against a single coin dumping or a rug.`
        : 'Swap part of your SOL into USDC through Jupiter to cut the SOL exposure your wallet carries. Your memecoins stay untouched.',
      label: usd ? `Swap ${fmtUsd(usd)} of SOL` : 'Swap SOL to USDC',
      links: {
        actions: [
          ...(usd ? [{ type: 'transaction', label: `Swap ${fmtUsd(usd)} of SOL`, href: href(usd) }] : []),
          { type: 'transaction', label: 'Swap', href: href('{usd}'), parameters: [{ name: 'usd', label: 'USD of SOL to move into USDC', required: true, type: 'number' }] },
        ],
      },
    }, 200, ACTION_HEADERS);
  }
  if (request.method !== 'POST') return json({ message: 'Method not allowed' }, 405, ACTION_HEADERS);
  let account;
  try { account = (await request.json()).account; } catch { /* handled below */ }
  if (!isAddress(account)) return json({ message: 'Missing or invalid account.' }, 400, ACTION_HEADERS);
  if (!usd) return json({ message: 'Enter a USD amount of at least $1.' }, 400, ACTION_HEADERS);
  if (usd > MAX_SWAP_USD) return json({ message: `One swap is capped at ${fmtUsd(MAX_SWAP_USD)} to keep price impact low. Split a bigger hedge into several swaps of ${fmtUsd(MAX_SWAP_USD)} or less.` }, 400, ACTION_HEADERS);
  try {
    const tx = await buildSwap(env, account, usd);
    const capped = tx.usd < usd * 0.99 ? ` (capped: you asked for ${fmtUsd(usd)}, the wallet keeps 0.02 SOL for fees)` : '';
    return json({ type: 'transaction', transaction: tx.transaction, message: `Swap ${tx.sol.toFixed(4)} SOL (about ${fmtUsd(tx.usd)}) into at least ${tx.minUsdc.toFixed(2)} USDC via Jupiter${capped}. Price impact ${(tx.impact * 100).toFixed(2)}%${tx.impact > 0.01 ? ': consider splitting it into smaller swaps' : ''}.` }, 200, ACTION_HEADERS);
  } catch (e) {
    return json({ message: e.message || 'Could not build the swap.' }, 422, ACTION_HEADERS);
  }
}

const tfetch = (url, init = {}) => fetch(url, { signal: AbortSignal.timeout(8000), ...init });

// Jupiter call with readable errors: a 429 or an HTML error page must not surface as a JSON parse error.
async function jup(url, init) {
  let r;
  try { r = await tfetch(url, init); } catch { throw new Error('Jupiter did not answer in time, try again.'); }
  if (r.status === 429) throw new Error('Jupiter is busy right now (rate limit), try again in a minute.');
  const d = await r.json().catch(() => null);
  if (!r.ok || !d) throw new Error(d?.error ? `Jupiter: ${d.error}` : `Jupiter returned an error (${r.status}), try again.`);
  return d;
}

export async function buildSwap(env, account, usd) {
  const priceRes = await tfetch(`https://lite-api.jup.ag/price/v3?ids=${SOL_MINT}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const solPrice = Number(priceRes?.[SOL_MINT]?.usdPrice);
  if (!solPrice) throw new Error('No SOL price right now, try again.');
  let balance;
  try { balance = Number((await rpc(env, 'getBalance', [account, { commitment: 'confirmed' }])).value || 0); } // native SOL only: what the swap can spend
  catch { throw new Error('Could not read the wallet balance, try again.'); }
  const reserve = 0.02e9; // keep SOL for fees and rent
  let lamports = Math.floor((usd / solPrice) * 1e9);
  if (balance - reserve <= 0) throw new Error('This wallet has no spare SOL to swap.');
  if (lamports > balance - reserve) lamports = balance - reserve;
  const quote = await jup(`https://lite-api.jup.ag/swap/v1/quote?inputMint=${SOL_MINT}&outputMint=${USDC_MINT}&amount=${lamports}&slippageBps=50`);
  if (!quote?.outAmount) throw new Error('Jupiter returned no route.');
  const swap = await jup('https://lite-api.jup.ag/swap/v1/swap', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ quoteResponse: quote, userPublicKey: account, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true, prioritizationFeeLamports: 'auto' }),
  });
  if (!swap?.swapTransaction) throw new Error(swap?.error || 'Jupiter could not build the transaction.');
  return { transaction: swap.swapTransaction, sol: lamports / 1e9, usd: (lamports / 1e9) * solPrice, minUsdc: Number(quote.otherAmountThreshold) / 1e6, impact: Number(quote.priceImpactPct || 0) };
}
