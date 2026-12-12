// Find real wallets that hold several Solana memecoins (candidates for the prefilled examples).
// Usage: node scripts/find_examples.mjs > /tmp/out.json   (reads COINGECKO_API_KEY from env file path in ENV_FILE)
import { readFileSync } from 'node:fs';
const envFile = process.env.ENV_FILE || '.env';
const KEY = readFileSync(envFile, 'utf8').match(/COINGECKO_API_KEY=(.*)/)[1].trim();
const uni = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const hits = new Map();
for (const u of uni) {
  const r = await fetch(`https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/${u.mint}/top_holders?holders=40`, { headers: { 'x-cg-pro-api-key': KEY } });
  if (!r.ok) { console.error(u.sym, r.status); continue; }
  const d = await r.json();
  for (const h of d.data.attributes.holders) {
    if (h.label) continue;
    const e = hits.get(h.address) || { address: h.address, coins: [], usd: 0 };
    e.coins.push(u.sym); e.usd += Number(h.value || 0);
    hits.set(h.address, e);
  }
}
const multi = [...hits.values()].filter((e) => e.coins.length >= 3).sort((a, b) => b.coins.length - a.coins.length || b.usd - a.usd);
console.log(JSON.stringify(multi.slice(0, 40), null, 1));
