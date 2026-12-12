// Precompute the example wallets shown on the landing page, so a judge's first click is instant and works
// even if an API is slow. Writes public/data/examples.json and public/data/examples/<wallet>.json.
// Usage: ENV_FILE=../longtail-research/.env node scripts/build_examples.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { analyzeWallet } from '../lib/analyze.mjs';

const KEY = readFileSync(process.env.ENV_FILE || '.env', 'utf8').match(/COINGECKO_API_KEY=(.*)/)[1].trim();
// Public wallets found through CoinGecko's top-holders endpoint. Titles describe the holdings, not the owner.
const EXAMPLES = [
  { wallet: '28RWPC6XPxSxUVjd27KiNRtcHVxKtd6cjms7eBcxiqdV', title: 'SOL plus Fartcoin', note: 'A public wallet that holds SOL next to its memecoins, so the hedge can be a plain swap.' },
  { wallet: 'AgnaNYcNXDL5Kzjptxb4tLF4NRs1GunRh2SdVCdLST3T', title: 'Political memes, little SOL', note: 'A public wallet of TRUMP, MELANIA, ZEREBRO and friends with a little SOL.' },
  { wallet: '9ZPsRWGkukYeWg2Z7eZ8NaTBZ1DSuBUVzLcGQWZgE4Y4', title: 'AI-agent coins', note: 'A public wallet spread over AI-agent memecoins.' },
  { wallet: 'GRWqbdwRLEyUKJKJfvfYUjxQDcaowTLu3ASBXznB4VKd', title: 'A $50k WEN bag', note: 'A public mid-size wallet, mostly WEN.' },
  { wallet: '95NeynbGtEjMcaLo8igg75przKhACdGgwq38R98mRS6y', title: 'One-coin BIRB whale', note: 'A public wallet that holds almost only BIRB.' },
];

mkdirSync('public/data/examples', { recursive: true });
const index = [];
for (const e of EXAMPLES) {
  const r = await analyzeWallet({ COINGECKO_API_KEY: KEY }, e.wallet);
  writeFileSync(`public/data/examples/${e.wallet}.json`, JSON.stringify(r));
  index.push({ ...e, band: r.grade?.band.label, justSol: r.justSol });
  console.log(e.title, '|', r.grade?.band.label, r.grade?.score?.toFixed(2), 'justSol', r.justSol?.toFixed(2), 'total', Math.round(r.total));
}
writeFileSync('public/data/examples.json', JSON.stringify(index, null, 1));
