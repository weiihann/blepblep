<div align="center">

<img src="./public/logo.png" alt="blepblep crowned shiba mascot" width="136" height="136" />

# blepblep

**A 5-story interactive Solana trader tower powered by the CoinGecko Onchain API.**

Paste any Solana wallet to ride the elevator to your realized PnL floor, inspect live whales, duel wallets head to head, spotlight trending long-tail tokens, and export an onchain rank card.

[![Live Demo](https://img.shields.io/badge/Live%20Demo-blepblep.workers.dev-DDA832?style=for-the-badge&logo=cloudflare&logoColor=1F2B46)](https://blepblep.weii-hann-work.workers.dev/)
[![CoinGecko Onchain API](https://img.shields.io/badge/Data-CoinGecko%20Onchain%20API-45A884?style=for-the-badge)](https://docs.coingecko.com/reference/endpoint-overview)
[![Hackathon](https://img.shields.io/badge/Superteam-Long%20Tail%20%C2%B7%20Consumer%20Apps-4B82E8?style=for-the-badge)](https://superteam.fun/earn/hackathon/long-tail#tracks-section)
[![License: MIT](https://img.shields.io/badge/License-MIT-1F2B46?style=for-the-badge)](./LICENSE)

<br />

<a href="https://blepblep.weii-hann-work.workers.dev/">
  <img src="./docs/tower-view.png" alt="blepblep 5-story Solana trader tower view" width="100%" />
</a>

</div>

---

## What you can do

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="./docs/penthouse-duel.png" alt="Penthouse floor with 100-trader roster and Compare vs Me duel drawer" width="100%" />
      <p align="center"><strong>Floor Roster and Head-to-Head Compare</strong></p>
      <p>Browse up to 100 live traders on each floor, filter by token or archetype, and open <strong>Compare vs Me</strong> to stack your realized PnL, win rate, and shared long-tail tokens against any trader in the tower.</p>
    </td>
    <td width="50%" valign="top">
      <img src="./docs/rank-card.png" alt="Shareable onchain Solana trader rank card modal" width="100%" />
      <p align="center"><strong>One-Click Onchain Rank Card</strong></p>
      <p>Generate a 2x Retina PNG floor pass with your critter emblem, earned floor badge, realized and unrealized PnL, and top CoinGecko long-tail winner.</p>
    </td>
  </tr>
</table>

- **5-story cutaway Tower View:** Watch all 5 floors animate together, then click any floor or paste a Solana wallet address to ride the elevator and zoom inside.
- **Long-Tail Token Spotlight:** Click any trending token pill, F3 ticker item, or F5 trophy pedestal, or paste a Solana token mint in **Token** mode, to view that token's top human traders across the tower.
- **Bought-and-traded PnL filter:** Excludes zero-buy airdrop and transfer sells (`total_buy_count <= 0`) and stablecoin bases so floor rankings reflect real trading activity.
- **Zero login required:** Paste any public Solana wallet address or click a preset floor sample to jump straight in.

## Floor tiers

Every wallet is placed on a floor using realized Solana PnL in US dollars.

| Floor | Name | Realized PnL tier | Interior scene |
| :---: | :--- | :--- | :--- |
| `F5` | **Penthouse** | `$100K+` | Sunlit dome, red carpet, and top-3 trending trophy pedestals |
| `F4` | **Sky Deck** | `$15K to $100K` | Sunset skyline terrace with string lights and telescope |
| `F3` | **Trading Floor** | `$2.5K to $15K` | Live scrolling CoinGecko trending ticker board and desks |
| `F2` | **Lobby** | `$500 to $2.5K` | Marble floor, brass check-in counter, and arched windows |
| `F1` | **Basement** | `Under $500` | Concrete cellar with hanging bulbs and underdog critters |

## Controls

| Input | Action |
| :--- | :--- |
| `T` | Toggle between the 5-story **Tower View** and the current floor interior |
| `1` to `5` | Ride the elevator directly to `F1` through `F5` |
| `A` and `D` | Walk your critter across the floor |
| `Space` | Hop your critter |
| `R` | Open or close the searchable 100-trader **Floor Roster** |
| Click critter or row | Open the **Wallet Inspector Drawer** and **Compare vs Me** duel |
| Click token pill or pedestal | Activate **Long-Tail Token Spotlight** for that token |

## Architecture

The client renders in zero-framework TypeScript and HTML5 Canvas2D. In production, a Cloudflare Worker serves the built Vite bundle from `ASSETS`, runs an hourly cron trigger (`0 * * * *`) to refresh the tower seed from CoinGecko, and persists all snapshots and per-wallet lookups inside a SQLite Durable Object (`BlepCache`).

```mermaid
flowchart LR
  Browser["Canvas2D Client (Vite)"] -->|"GET /api/*"| Worker["Cloudflare Worker (src/worker/index.ts)"]
  Browser -->|"Static UI & Logo"| Assets["Workers Static Assets (dist/)"]
  Cron["Hourly Cron (0 * * * *)"] --> Worker
  Worker <-->|"Read & Write Cache"| DO["SQLite Durable Object (BlepCache)"]
  Worker -->|"Seed & On-Demand Lookups"| CG["CoinGecko Onchain API (Analyst)"]
```

### CoinGecko Onchain API endpoints

| Endpoint | Purpose | Cache TTL |
| :--- | :--- | :--- |
| `GET /onchain/networks/solana/trending_pools` | Fetch pages 1 and 2 (up to 34 non-stablecoin pools) | 60 min (cron) |
| `GET /onchain/networks/solana/tokens/{mint}/top_traders` | Populate up to 100 live traders per floor and Token Spotlight | 60 min |
| `GET /onchain/networks/solana/tokens/{mint}` | Fetch token symbol, price, and 24h volume for Token Spotlight | 60 min |
| `GET /onchain/wallets/{address}/pnl` | Compute floor placement, adjusted realized PnL, win rate, and top winner | 60 min |
| `GET /onchain/wallets/{address}/balances` | Display live Solana token holdings in the inspector drawer | 60 min |
| `GET /onchain/wallets/{address}/trades` | Display recent DEX swaps in the inspector drawer | 60 min |

### Backend HTTP routes

| Route | Response |
| :--- | :--- |
| `GET /api/health` | Runtime mode (`live` or `sample`), cache binding state, and seed timestamp |
| `GET /api/floors` | Floor metadata, up to 100 live traders per floor, floor stats, trending pools, and presets |
| `GET /api/wallet/:address` | Wallet floor assignment, adjusted PnL, archetype, and critter traits |
| `GET /api/wallet/:address/detail` | Full profile, token stats, Solana balances, and recent DEX swaps |
| `GET /api/token/:address/traders` | Token metadata and live human top traders grouped across `F1` to `F5` |

## Project layout

```text
blepblep/
├── index.html                    # App shell and Google Fonts
├── slides.html                   # 3-slide hackathon pitch deck
├── LICENSE                       # MIT license
├── public/                       # Crowned blep Shiba logo and favicon
├── docs/                         # README screenshots and pitch script
├── src/
│   ├── shared/domain.ts          # Floor tiers, archetypes, critter mapping, address validation
│   ├── server/coingecko.ts       # CoinGecko Onchain client, seed job, PnL adjustment, caches
│   ├── server/index.ts           # Stateless local Bun HTTP server
│   ├── worker/index.ts           # Cloudflare Worker entry and BlepCache SQLite Durable Object
│   └── client/
│       ├── main.ts               # App controller, elevator transitions, spotlight state
│       ├── net.ts                # Typed API client
│       ├── audio/sound.ts        # Procedural WebAudio elevator and UI chimes
│       ├── visual/               # Hand-inked Canvas2D tower stage, floor themes, and critters
│       └── ui/                   # Top HUD, Floor Roster, Loupe, Inspector/Duel Drawer, Rank Card
├── tests/                        # Unit and integration tests (domain, CoinGecko, server, worker)
├── wrangler.jsonc                # Cloudflare Workers Free config with BlepCache DO and hourly cron
└── .github/workflows/deploy.yml  # CI checks and automatic Cloudflare Workers deployment
```

## Run locally

Prerequisites: Bun 1.3 or newer.

1. Copy the environment template and optionally add your CoinGecko Analyst key. Leave `COINGECKO_API_KEY` empty to run in zero-network sample mode.

```bash
cp .env.example .env
```

2. Install dependencies and start the Vite client alongside the local Bun API server.

```bash
bun install
bun run dev
```

3. Open `http://localhost:5173/`.

### Production build

Build the Vite bundle and run the standalone Bun server on `http://127.0.0.1:8788`.

```bash
bun run build
bun run start
```

### Verification

Run typechecks, unit tests, and the production client bundle check.

```bash
bun run typecheck
bun test
bun run build
```

## Deploy on Cloudflare Workers Free

[wrangler.jsonc](./wrangler.jsonc) runs on the Cloudflare Workers Free tier using a SQLite Durable Object (`BlepCache`) for shared caching and an hourly cron trigger (`0 * * * *`) for seeding.

1. Add three repository secrets in GitHub under **Settings > Secrets and variables > Actions**:
   - `CLOUDFLARE_API_TOKEN` (Workers Scripts edit permission)
   - `CLOUDFLARE_ACCOUNT_ID`
   - `COINGECKO_API_KEY`
2. Push to `main`. [.github/workflows/deploy.yml](./.github/workflows/deploy.yml) runs `bun run typecheck`, `bun test`, `bun run build`, deploys with `bun x wrangler@4 deploy`, and syncs `COINGECKO_API_KEY`.

## License

MIT. See [LICENSE](./LICENSE).
