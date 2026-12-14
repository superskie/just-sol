# Method and limits

The same text as sections "How the app measures a wallet" and "Limits" of the [Proof page](https://just-sol.pages.dev/proof), kept here so it reads on GitHub. The code is in `lib/analyze.mjs` (the wallet analysis), `lib/stats.mjs` (the statistics, unit tested in `test/`), `scripts/study.mjs` (census and calibration) and `scripts/real_wallets.mjs` (the real-wallet census).

## How the app measures a wallet

1. **Holdings.** Native SOL and every SPL and Token-2022 balance from Solana RPC. Staked SOL (mSOL, JitoSOL, bSOL, JupSOL, INF) counts as SOL. Stablecoins are cash and stay out of the math.
2. **Prices and history.** CoinGecko onchain API: token info and USD prices, the deepest pool of each coin, then 4-hour OHLCV candles from that pool. Tokens with under $1k traded in 24h are treated as spam or airdrops: their quoted price is not trusted and they stay out of the totals. Tokens with under $20k of pool liquidity are not graded: they stay out of every number and no hedge is sized for them. Of the rest, the top 10 coins by value are graded. A coin is left ungraded (out of every number, no hedge sized for it) if its deepest pool had no trade in 24h, it has under 60 days of candles, or more than 35% of its 4-hour bars had no trade. Wallets with more than 240 tokens are priced on the first 240.
3. **Just SOL share.** R² of the wallet's 4-hour returns (today's weights) on SOL's over the last 90 days.
4. **Real bets.** (Σ wᵢσᵢ)² / σ²ₚ: how many independent positions would give the same diversification. Ten coins that all follow SOL closely count as about one bet.
5. **Grade.** Walk-forward: fit the hedge ratio (beta) on 30 days, measure the volatility it removes on the next 7 days it never saw, roll weekly. The grade uses the weaker quarter of those weeks: 35% or more is Mostly SOL, 20 to 35% Partly SOL, 5 to 20% Barely SOL, under 5% Hardly SOL.
6. **The move.** Hedge size = the wallet's 30-day beta to SOL × graded value (the same 30-day fit the grade tests). For Hardly SOL wallets no size is offered. If the wallet holds SOL, swapping that SOL into USDC removes the same exposure as a short with no funding or liquidation; the app offers it as a Solana Action that builds a Jupiter swap for your wallet to sign. Anything beyond the SOL you hold would need a perp short, which the app sizes but never places.
7. **Worst and best week.** Every 7-day stretch after the first 30 days, today's holdings, hedge sized on the 30 days before that stretch.

## The calibration study (`public/data/proof.json`)

1,200 random wallets (2 to 8 coins with skewed weights, half of them also holding 0 to 60% in SOL) built from 37 Solana memecoins. Each was graded at one of three cutoffs using only the 90 days before it, with the same grade rule as the app. Then a SOL hedge sized on the 30 days before the cutoff was held for the next 30 days, and we measured how much of the wallet's volatility it removed. The file stores, per grade, the number of wallets, the median and lower-quartile reduction, the share that got worse and the share that reached the grade's floor. The counts quoted in the README ("1,197 of 1,200") are those shares times the band sizes; the Proof page recomputes them from the file on every load.

Two units appear side by side and must not be mixed: the census reports R² (the share of a coin's variance that SOL explains), the study reports volatility removed. A coin with an R² of 27% can lose at most about 15% of its volatility to a perfect hedge (1 minus the square root of 0.73).

## The real-wallet census (`public/data/wallets.json`)

The unlabeled top-40 holders (CoinGecko `top_holders`) of each census coin, kept if the account is a plain wallet (owned by the System Program), holds 3 or more census memecoins worth $100 or more each, holds at most 240 tokens, has 3 or more coins that pass the app's checks, has at least 30% of its value graded and is under $25M. Each kept wallet is run through the app's own analysis, and the same math is repeated on the coins alone (SOL held directly left out), which is the number the page leads with. The file lists every drop reason with its count. These are large holders, not typical users, and the holdings are a snapshot of the run day: it is a census of today's bags, not a forward test.

## Limits

- **Survivorship.** Only coins alive and listed today are in the census and the random wallets. Coins that died or rugged are missing, and a SOL short never protects against those.
- **One market regime.** The data covers the last few months. Memecoins tend to move with SOL more in sell-offs and less in meme manias.
- **4-hour candles on thin pools.** A bar with no trade repeats the last price, which pulls beta down. Coins with many empty bars are left ungraded.
- **Today's weights.** The replay assumes you held today's mix all along.
- **Overlap.** The three study cutoffs are 15 days apart on the same coin list: the 30-day outcome windows overlap and the wallets share coins, so the 1,200 results are far from 1,200 independent tests.
- **Not advice.** The app reads data and builds an unsigned swap only when you ask for one.
