// Build the hedge swap for a wallet (same code as POST /api/actions/hedge) and simulate it on Solana mainnet.
// Usage: npm run simulate -- <wallet> [usd]   (needs no keys; SOLANA_RPC_URL from .env is used if set)
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { buildSwap } from '../lib/handlers.mjs';
import { rpc, isAddress } from '../lib/data.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const env = { ...process.env };
const envFile = join(root, '.env');
if (existsSync(envFile)) for (const line of readFileSync(envFile, 'utf8').split('\n')) {
  const i = line.indexOf('=');
  if (i > 0 && !line.startsWith('#')) env[line.slice(0, i).trim()] ??= line.slice(i + 1).trim();
}

const [wallet, usdArg] = process.argv.slice(2);
if (!isAddress(wallet)) { console.error('Usage: npm run simulate -- <wallet> [usd]'); process.exit(2); }
const usd = Number(usdArg || 50);
const tx = await buildSwap(env, wallet, usd);
console.log(`Built: swap ${tx.sol.toFixed(4)} SOL (about $${tx.usd.toFixed(2)}) into at least ${tx.minUsdc.toFixed(2)} USDC, price impact ${(tx.impact * 100).toFixed(2)}%`);
const sim = await rpc(env, 'simulateTransaction', [tx.transaction, { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' }]);
const v = sim.value || sim;
console.log(`Simulation: ${v.err ? 'FAILED ' + JSON.stringify(v.err) : 'no error'}, ${v.unitsConsumed} compute units`);
if (v.err) { console.log((v.logs || []).slice(-8).join('\n')); process.exit(1); }
