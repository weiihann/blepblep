# blepblep

A 5-level interactive Solana trader tower built for the Superteam and CoinGecko Long Tail hackathon, using the hand-inked Canvas2D critter aesthetic of `nodnod` and CoinGecko Onchain APIs.

## How it works

1. Five floors rank Solana wallets by realized profit and loss in US dollars:
   - F1 Basement: under $0
   - F2 Lobby: $0 to $1K
   - F3 Trading Floor: $1K to $10K
   - F4 Sky Deck: $10K to $100K
   - F5 Penthouse: $100K+
2. Every 60 minutes, the Bun server queries pages 1 and 2 of CoinGecko `/onchain/networks/solana/trending_pools` and `/onchain/networks/solana/tokens/{mint}/top_traders` (`traders=50`) across up to 34 trending Solana pools in parallel batches, returning up to 100 deduplicated traders per floor with realized PnL, ROI, buy and sell USD volume, entry and exit prices, and trader archetypes. Because `top_traders` returns profitable wallets only, any unfilled Basement slots display explicitly badged `DEMO` placeholders with no fabricated holdings or swaps.
3. Per-wallet lookups (`/onchain/wallets/{address}/pnl`, `/balances`, and `/trades`) run only on demand when a visitor pastes a wallet or clicks a critter or roster row, cached on the server for 60 minutes.
4. Use keys `1` through `5` to ride the elevator between floors, `A` and `D` to walk, `Space` to hop, and `R` to open the Floor Trader Roster leaderboard.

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

The built server serves both `/api/*`, `/ws`, and static assets from `dist/` on `http://127.0.0.1:8788`.

## Verification

```bash
bun run typecheck
bun test
bun run build
```
