import { analyzeWallet } from '../lib/analyze.mjs';
import { readFileSync } from 'node:fs';
const KEY = readFileSync(process.env.ENV_FILE, 'utf8').match(/COINGECKO_API_KEY=(.*)/)[1].trim();
for (const w of process.argv.slice(2)) {
  try {
    const r = await analyzeWallet({ COINGECKO_API_KEY: KEY }, w);
    console.log(w.slice(0, 6), 'tot', Math.round(r.total || 0), 'sol', Math.round(r.solDirectUsd), 'stab', Math.round(r.stableUsd), 'ung', r.ungraded.length, Math.round(r.ungradedUsd), '|', r.grade?.band.label, r.grade?.score?.toFixed(2), 'justSol', r.justSol?.toFixed(2), 'bets', r.effectiveBets?.toFixed(1), '/', r.positions, '|', r.holdings?.slice(0, 6).map(h => h.symbol + ':' + Math.round(h.weight * 100)).join(' '));
  } catch (e) { console.log(w.slice(0, 6), 'ERR', e.message); }
}
