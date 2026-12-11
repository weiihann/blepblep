<p align="center">
  <img src="./public/logo.png" alt="blepblep logo" width="128" height="128" />
</p>

# blepblep

A 5-story interactive Solana trader tower built for the Superteam and CoinGecko Long Tail hackathon, using the hand-inked Canvas2D critter aesthetic of `nodnod` and CoinGecko Onchain APIs.

## How it works

1. Five floors rank Solana wallets by realized profit and loss in US dollars:
   - F1 Basement: under $500
   - F2 Lobby: $500 to $2.5K
   - F3 Trading Floor: $2.5K to $15K
   - F4 Sky Deck: $15K to $100K
   - F5 Penthouse: $100K+
2. Start in the full 5-story cutaway Tower View where all 5 floors animate simultaneously, then click any floor or paste a Solana wallet address to ride the brass elevator and zoom into that room.
3. Every 60 minutes, the stateless Bun server queries pages 1 and 2 of CoinGecko `/onchain/networks/solana/trending_pools` and `/onchain/networks/solana/tokens/{mint}/top_traders` (`traders=50`) across up to 34 non-stablecoin Solana pools in parallel batches, populating up to 100 live human traders on every floor from F1 through F5.
4. Click any trending coin pill, F3 scrolling ticker item, or F5 trophy pedestal, or paste any Solana token mint in Token mode, to spotlight that coin's real traders across the entire 5-story tower.
5. Paste your own Solana wallet to unlock Head-to-Head Compare vs Me inside any trader's inspector drawer, comparing realized profit and loss, win rate, shared long-tail tokens, and top missed plays.
6. Per-wallet lookups (`/onchain/wallets/{address}/pnl`, `/balances`, `/trades`) and token spotlight lookups run only on demand and cache on the server for 60 minutes.

## Controls

- `T` toggles between the 5-story Tower View and the zoomed-in floor interior.
- `1` through `5` rides the elevator directly into F1 through F5.
- `A` and `D` walk your critter, `Space` hops, and `R` opens the 100-trader Floor Roster.
- Click any critter, roster row, ticker token, or trophy pedestal to inspect live CoinGecko data.

## Run locally

Prerequisites: Bun 1.3+.

```bash
cp .env.example .env
# Add COINGECKO_API_KEY (Analyst plan) to .env, or leave blank for sample mode
bun install
bun run dev
```

Open `http://localhost:5173/`.

## Production build and run

```bash
bun run build
bun run start
```

The stateless server serves `/api/*` and `dist/` on `http://127.0.0.1:8788`.

## Verification

```bash
bun run typecheck
bun test
bun run build
```
