<p align="center"><img src="docs/banner.png" alt="Just SOL? Your bag is just SOL in a costume." width="100%"></p>

# Just SOL?

**Paste a Solana wallet. See how much of its swings is just SOL, what a SOL hedge would have removed in weeks it never saw, and the one move that takes that part out.**

Most Solana memecoins have no perp, so holders who want less risk have one tool: sell. But a big part of a memecoin's moves is SOL itself. Just SOL? measures that part for a whole wallet from CoinGecko onchain data, grades how well a SOL hedge would work (out of sample, calibrated on random wallets), and, if the wallet holds SOL, builds the hedge as a plain SOL to USDC swap you sign in your own wallet. It also says plainly when a hedge will not help.

Start with the "SOL plus Fartcoin" example: it shows the full flow, including the swap you can sign.

Demo video: <link>

Live app: **https://just-sol.pages.dev** · Proof page: [just-sol.pages.dev/proof](https://just-sol.pages.dev/proof) · Track: Analytics, Data & Media (Long Tail hackathon, CoinGecko API x Superteam)

| Landing | Result |
|---|---|
| ![Landing](docs/1-landing.png) | ![Result](docs/2-result.png) |
| **The move (Solana Action)** | **Proof: calibration** |
| ![The move](docs/3-move.png) | ![Proof](docs/4-proof.png) |

## What we found

**Real wallets (snapshot of 14 Dec 2026):** we ran the app on 67 large holders of Solana memecoins. **52 of 67 have under 2 real bets in their coins.** The median wallet holds 9 coins and 1.6 bets, and SOL explains a median 59% of the swings of its coins alone (SOL held directly left out). On coins alone, 58 of 67 grade Mostly or Partly SOL.

How that sample was built: the unlabeled top-40 holders of each of the 34 census coins (CoinGecko `top_holders`: 1,360 rows, 881 distinct addresses, 753 plain wallets). 570 of the 753 hold just one of the 34 coins; 131 hold 3 or more worth $100 or more each. Of those, 54 were dropped for holding more than 240 tokens (the app prices only the first 240), 8 for a graded value above $25M and 2 because under 30% of their value could be graded. These are large holders, not typical users; the "coins" are each wallet's top 10 tokens that pass the app's checks, memecoin or not (median 4 of them are census memecoins); and it is a census of today's bags, not a forward test. Sortable table with a link per wallet on the [Proof page](https://just-sol.pages.dev/proof); raw rows and every drop reason in [`public/data/wallets.json`](public/data/wallets.json).

**Random bags (12 Dec 2026 run):**

- **One memecoin is not SOL.** For **27 of 34** Solana memecoins, SOL explains under half of the coin's 4-hour moves (median 27%). Only 2 of 34 barely follow SOL at all (under 10%).
- **But nearly all of them lean on it.** **31 of 34** move at least 0.75% for each 1% SOL move.
- **A bag of them is SOL.** We hedged **1,200 random memecoin bags** (built from 37 coins) with SOL for 30 days the hedge had never seen: **1,197 got calmer, 3 got worse**. Median volatility removed: 34%.
- **The grade holds up.** **993 of 1,134** bags graded above Hardly SOL got at least their grade's floor over those 30 days. Bags with no SOL of their own: 625 of 627 got calmer.
- **Selling is often the only other tool.** **18 of 34** have no Hyperliquid perp.

Read these with their limits: the bags are random draws from 37 coins alive today, not real wallets, half of them also hold SOL, and the three cutoffs overlap, so this is far from 1,200 independent tests. "Calmer" means lower volatility, not higher return. Every count is recomputed from the raw files on the [Proof page](https://just-sol.pages.dev/proof).

## What you get for a wallet

- **Just SOL share**: the share of the wallet's 4-hour swings that SOL explains over the last 90 days.
- **Real bets**: ten coins that all follow SOL closely count as about one bet.
- **Hedge grade** (Mostly / Partly / Barely / Hardly SOL): walk-forward test, hedge fitted on 30 days and measured on the next 7 days it never saw, rolled weekly. The grade uses the weaker quarter of those weeks, and the page shows what wallets with the same grade got over the next 30 days in the calibration study.
- **Where the SOL sits**: SOL held directly versus SOL exposure hidden inside the coins (value times 30-day beta). The hedge size uses the same 30-day fit the grade tests.
- **The move**: the hedge size. If the wallet holds SOL, a SOL to USDC swap through Jupiter, offered as a Solana Action that your wallet signs. The rest would need a SOL perp short, which the app sizes but never places.
- **Worst and best week** in dollars, unhedged versus hedged (hedge sized on the 30 days before that week), so the upside you give up is on the page too.
- **Coin by coin**: value, R² and beta to SOL, share of the wallet's risk, and a flag on coins a SOL hedge does nothing for.
- **Sources**: every CoinGecko call behind the numbers (key removed).

## Run it locally

The five example wallets and the whole Proof page run with no key and no `.env`: clone, `npm start`, click an example. Needs Node 20 or newer, no dependencies.

```bash
git clone https://github.com/superskie/just-sol && cd just-sol
npm start                     # http://127.0.0.1:8788, examples and /proof work right away
npm test                      # unit tests for the statistics and the analysis
cp .env.example .env          # optional: put your CoinGecko key in .env to analyze any pasted wallet
```

The examples are precomputed snapshots (`public/data/examples/`); "Re-run it live" and any pasted wallet call the API and need the key. To refresh the data files:

```bash
npm run study      # census + calibration -> public/data/census.json, public/data/proof.json (about 2 minutes)
npm run examples   # example wallet snapshots -> public/data/examples*.json
npm run wallets    # real-wallet census -> public/data/wallets.json (about 600 CoinGecko calls, 20 minutes on public RPC)
```

### Deploy (Cloudflare Pages, free plan)

```bash
npx wrangler pages project create just-sol --production-branch main
npx wrangler pages secret put COINGECKO_API_KEY --project-name just-sol
npm run deploy
```

Also set `SOLANA_RPC_URL` as a secret (any mainnet RPC URL with a free key, e.g. Helius or QuickNode; a bare Helius API key works too): public RPCs often refuse requests from Cloudflare.

The "Open the swap in your wallet" button opens the app's own signing page (`/sign`: Phantom, Solflare or Backpack), which also works locally. The secondary "Or swap on Jupiter" button opens jup.ag for a manual swap.

To check the swap without signing anything: `npm run simulate -- <wallet> [usd]` builds the same transaction the Action returns for that wallet and runs `simulateTransaction` on mainnet (no keys needed).

`public/` is the static site; `functions/` holds the API (`/api/analyze`), the Solana Action (`/api/actions/hedge`) and `/actions.json`. The local server (`server.mjs`) runs the same handlers from `lib/handlers.mjs`.

## How the CoinGecko API is used

All market data comes from the CoinGecko onchain API (`pro-api.coingecko.com/api/v3/onchain`, Analyst plan):

| Endpoint | Used for |
|---|---|
| `/networks/solana/tokens/multi/{addresses}` | Symbol, name, logo and USD price of every token in the wallet (30 per call) |
| `/networks/solana/tokens/{address}/pools` | The deepest pool of each coin (liquidity gate: at least $20k) |
| `/networks/solana/pools/{pool}/ohlcv/hour?aggregate=4&token={address}` | 90 days of 4-hour candles per coin and for SOL: every beta, R², grade, replay and effective-bets number |
| `/networks/solana/tokens/{address}/top_holders` | The real-wallet census (top 40 holders of each census coin, labelled accounts left out) and the public example wallets |
| `/coins/markets?category=solana-meme-coins`, `/coins/{id}` | The census and calibration universe (Solana memecoins and their mints) |

The key stays on the server (Pages Function secret). Each result lists the CoinGecko request URLs behind it (the wallet reads and the other APIs are named, not linked, so no RPC key leaks).

## How Solana is used

- **Wallet reads**: native SOL, SPL and Token-2022 balances through Solana RPC (`getBalance`, `getTokenAccountsByOwner`). Staked SOL tokens count as SOL.
- **Solana Action**: `GET /api/actions/hedge?usd=N` describes the action, `POST` returns an unsigned Jupiter swap transaction (SOL to USDC) for the visitor's account; `/actions.json` makes it discoverable. The page signs it on its own `/sign` page (Phantom, Solflare, Backpack; the signing library is served from the site). Nothing is signed or sent by the server. `npm run simulate` builds the transaction and simulates it on mainnet (last run on 13 Dec 2026: no error, about 75k compute units).
- **Tested on mainnet (13 Dec 2026)**: the live Action (`POST /api/actions/hedge?usd=6.5`) returned a swap of 0.1130 SOL into at least 6.47 USDC; signed and sent, it landed with no error and delivered 6.50 USDC: [`2PTMGS…fdrJF` on Solscan](https://solscan.io/tx/2PTMGSrESwwZfv2CaaiDVqMsPHHwRPaLrkWzrJnomqxuY24g23rGkSQ4pHTaHGBitAiwBMm6EDE9ucZX18VfdrJF).
- **Onchain market data**: all prices come from Solana DEX pools (through CoinGecko), which is what makes coins with no CEX listing or perp measurable.

## Method and limits

The [Proof page](https://just-sol.pages.dev/proof) has the census, the calibration table, the real-wallet table and the full method; the method and limits are also in [docs/METHOD.md](docs/METHOD.md). In short: random wallets graded at a cutoff with only the data before it, then a SOL hedge sized on the 30 days before the cutoff held for 30 days. The bands order correctly (median volatility removed over the next 30 days, latest run: Mostly 55%, Partly 39%, Barely 28%, Hardly 20%), and under 1% of wallets got worse. Memecoin-only wallets get less from the hedge (Partly 36%, Barely 27%, Hardly 19%), and few of them reach Mostly SOL. The random wallets share coins and overlapping windows, so they are far from independent tests. Limits: survivorship (dead coins are missing, and no SOL hedge protects against a rug), one market regime, 4-hour candles on thin pools, today's weights. Not financial advice.

Other data: SOL perp funding and the perp list from the Hyperliquid info API; swap quotes and transactions from the Jupiter API.

Data provided by [CoinGecko](https://www.coingecko.com/en/api).

## Credits

Mascot Solly: original art generated for this project with Grok Imagine, cut out and animated here.

## License

MIT
