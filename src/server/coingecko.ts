import { z } from 'zod';
import {
  FLOOR_IDS,
  FLOORS,
  classifyTraderArchetype,
  computeRoiPct,
  critterStyleForWallet,
  floorForRealizedPnl,
  parseSolanaAddress,
  shortAddress,
  type FloorId,
  type FloorStats,
  type FloorsResponse,
  type NpcTrader,
  type SolanaAddress,
  type TokenHighlight,
  type TokenSpotlightResponse,
  type TraderArchetype,
  type TraderSource,
  type TrendingPoolSummary,
  type WalletBalanceRow,
  type WalletDetail,
  type WalletProfile,
  type WalletSwapRow,
} from '../shared/domain.ts';

const COINGECKO_BASE_URL = 'https://pro-api.coingecko.com/api/v3';
export const CACHE_TTL_MS = 60 * 60 * 1000;
export const SEED_REFRESH_INTERVAL_MS = 60 * 60 * 1000;
const DEFAULT_MAX_CREDITS = 5_000;
const MAX_TRENDING_TOKENS = 34;
const DEFAULT_SEED_CONCURRENCY = 5;
const MIN_NPCS_PER_FLOOR = 5;
const MAX_NPCS_PER_FLOOR = 100;
const AUTOMATED_TRADE_THRESHOLD = 1_000;
const WALLET_AUTOMATED_TRADE_THRESHOLD = 2_500;

const EXCLUDED_MINTS = new Set<string>([
  'So11111111111111111111111111111111111111112',
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
  '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo',
  'USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA',
  '2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH',
  'HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr',
  'BenJy1n3WTx9mTjEvy63e8Q1j4RqUc6E4VBMz3ir4Wo6',
]);

const EXCLUDED_SYMBOLS = new Set<string>([
  'SOL',
  'WSOL',
  'USDC',
  'USDT',
  'PYUSD',
  'USDS',
  'USDG',
  'DAI',
  'FDUSD',
  'USDE',
  'USD1',
  'CASH',
  'USDY',
  'USX',
  'EURC',
  'BUSD',
  'TUSD',
  'FRAX',
  'USDY',
]);

const numericValueSchema = z
  .union([z.number(), z.string(), z.null(), z.undefined()])
  .transform((value): number | null => {
    if (value === null || value === undefined || value === '') {
      return null;
    }
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  });

const integerValueSchema = z
  .union([z.number(), z.string(), z.null(), z.undefined()])
  .transform((value): number => {
    if (value === null || value === undefined || value === '') {
      return 0;
    }
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : 0;
  });

interface ParsedTopTrader {
  readonly address: string;
  readonly label: string | null;
  readonly realized_pnl_usd: number | null;
  readonly unrealized_pnl_usd: number | null;
  readonly total_buy_usd: number | null;
  readonly total_sell_usd: number | null;
  readonly average_buy_price_usd: number | null;
  readonly average_sell_price_usd: number | null;
  readonly token_balance: number | null;
  readonly total_buy_count: number;
  readonly total_sell_count: number;
  readonly explorer_url: string | null;
}

function parseFiniteNum(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseNonNegInt(value: unknown): number {
  const num = parseFiniteNum(value);
  return num !== null && num > 0 ? Math.trunc(num) : 0;
}

function parseOptionalStr(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function parseTopTradersPayload(raw: unknown): ParsedTopTrader[] {
  if (!raw || typeof raw !== 'object') {
    return [];
  }
  const data = (raw as { data?: unknown }).data;
  if (!data || typeof data !== 'object') {
    return [];
  }
  const attributes = (data as { attributes?: unknown }).attributes;
  if (!attributes || typeof attributes !== 'object') {
    return [];
  }
  const traders = (attributes as { traders?: unknown }).traders;
  if (!Array.isArray(traders)) {
    return [];
  }
  const out: ParsedTopTrader[] = [];
  for (const row of traders) {
    if (!row || typeof row !== 'object') {
      continue;
    }
    const r = row as Record<string, unknown>;
    if (typeof r.address !== 'string') {
      continue;
    }
    out.push({
      address: r.address,
      label: parseOptionalStr(r.label),
      realized_pnl_usd: parseFiniteNum(r.realized_pnl_usd),
      unrealized_pnl_usd: parseFiniteNum(r.unrealized_pnl_usd),
      total_buy_usd: parseFiniteNum(r.total_buy_usd),
      total_sell_usd: parseFiniteNum(r.total_sell_usd),
      average_buy_price_usd: parseFiniteNum(r.average_buy_price_usd),
      average_sell_price_usd: parseFiniteNum(r.average_sell_price_usd),
      token_balance: parseFiniteNum(r.token_balance),
      total_buy_count: parseNonNegInt(r.total_buy_count),
      total_sell_count: parseNonNegInt(r.total_sell_count),
      explorer_url: parseOptionalStr(r.explorer_url),
    });
  }
  return out;
}

const tokenInfoResponseSchema = z.object({
  data: z
    .object({
      attributes: z
        .object({
          address: z.string().optional(),
          name: z.string().nullable().optional(),
          symbol: z.string().nullable().optional(),
          price_usd: numericValueSchema.optional(),
          volume_usd: z
            .object({
              h24: numericValueSchema.optional(),
            })
            .nullable()
            .optional(),
        })
        .optional(),
    })
    .nullable()
    .optional(),
});

const walletPnlResponseSchema = z.object({
  data: z
    .object({
      attributes: z
        .object({
          wallet_address: z.string().optional(),
          total_realized_pnl_usd: numericValueSchema.optional(),
          total_unrealized_pnl_usd: numericValueSchema.optional(),
          total_tokens: integerValueSchema.optional(),
          networks: z
            .array(
              z.object({
                network: z.string().optional(),
                realized_pnl_usd: numericValueSchema.optional(),
                unrealized_pnl_usd: numericValueSchema.optional(),
                tokens: integerValueSchema.optional(),
              }),
            )
            .nullable()
            .optional(),
          token_stats: z
            .array(
              z.object({
                network: z.string().optional(),
                address: z.string().optional(),
                name: z.string().nullable().optional(),
                symbol: z.string().nullable().optional(),
                realized_pnl_usd: numericValueSchema.optional(),
                unrealized_pnl_usd: numericValueSchema.optional(),
                total_buy_usd: numericValueSchema.optional(),
                total_sell_usd: numericValueSchema.optional(),
                average_buy_price_usd: numericValueSchema.optional(),
                average_sell_price_usd: numericValueSchema.optional(),
                total_buy_count: integerValueSchema.optional(),
                total_sell_count: integerValueSchema.optional(),
              }),
            )
            .nullable()
            .optional(),
        })
        .optional(),
    })
    .nullable()
    .optional(),
});

const walletBalancesResponseSchema = z.object({
  data: z
    .object({
      attributes: z
        .object({
          total_value_usd: numericValueSchema.optional(),
          total_holdings: integerValueSchema.optional(),
          balances: z
            .array(
              z.object({
                network: z.string().optional(),
                address: z.string().optional(),
                name: z.string().nullable().optional(),
                symbol: z.string().nullable().optional(),
                balance: numericValueSchema.optional(),
                price_usd: numericValueSchema.optional(),
                value_usd: numericValueSchema.optional(),
                h24_price_change_percentage: numericValueSchema.optional(),
              }),
            )
            .nullable()
            .optional(),
        })
        .optional(),
    })
    .nullable()
    .optional(),
});

const walletTradesResponseSchema = z.object({
  data: z
    .array(
      z.object({
        attributes: z
          .object({
            tx_hash: z.string().optional(),
            block_timestamp: z.string().optional(),
            kind: z.string().optional(),
            pool_dex: z.string().optional(),
            volume_in_usd: numericValueSchema.optional(),
            from_token_address: z.string().optional(),
            to_token_address: z.string().optional(),
            from_token_amount: numericValueSchema.optional(),
            to_token_amount: numericValueSchema.optional(),
          })
          .optional(),
      }),
    )
    .nullable()
    .optional(),
});

interface SampleTraderSeed {
  readonly wallet: string;
  readonly displayName: string;
  readonly floorId: FloorId;
  readonly realizedPnlUsd: number;
  readonly unrealizedPnlUsd: number | null;
  readonly buys: number;
  readonly sells: number;
  readonly tokenSymbol: string;
  readonly tokenName: string;
  readonly tokenAddress: string;
  readonly quote: string;
  readonly extraTokens?: readonly TokenHighlight[];
}

const SAMPLE_TRENDING_POOLS: readonly TrendingPoolSummary[] = [
  {
    tokenAddress: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
    symbol: 'WIF',
    name: 'dogwifhat',
    priceChange24hPct: 14.8,
    volume24hUsd: 42_500_000,
  },
  {
    tokenAddress: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    symbol: 'BONK',
    name: 'Bonk',
    priceChange24hPct: 9.4,
    volume24hUsd: 38_100_000,
  },
  {
    tokenAddress: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr',
    symbol: 'POPCAT',
    name: 'Popcat',
    priceChange24hPct: 18.2,
    volume24hUsd: 29_400_000,
  },
  {
    tokenAddress: '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump',
    symbol: 'FARTCOIN',
    name: 'Fartcoin',
    priceChange24hPct: 24.6,
    volume24hUsd: 54_200_000,
  },
  {
    tokenAddress: '2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv',
    symbol: 'PENGU',
    name: 'Pudgy Penguins',
    priceChange24hPct: 7.1,
    volume24hUsd: 31_800_000,
  },
  {
    tokenAddress: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    symbol: 'JUP',
    name: 'Jupiter',
    priceChange24hPct: 4.3,
    volume24hUsd: 22_900_000,
  },
];

const SAMPLE_TRADER_SEEDS: readonly SampleTraderSeed[] = [
  {
    wallet: '5xN3vK7pQ2mR8tW4yB6cF9hJ1kL3nP5qS7uV9wX2yZ4a',
    displayName: 'BobaDip',
    floorId: 1,
    realizedPnlUsd: -4_820,
    unrealizedPnlUsd: -310,
    buys: 29,
    sells: 24,
    tokenSymbol: 'WIF',
    tokenName: 'dogwifhat',
    tokenAddress: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
    quote: 'Bought the top candle twice, brewing chamomile tea down here.',
  },
  {
    wallet: '7kP9mR2vW4xY6zB8cD1fG3hJ5kM7nQ9rS2tU4vW6xY8z',
    displayName: 'RainyPaws',
    floorId: 1,
    realizedPnlUsd: -1_340,
    unrealizedPnlUsd: -120,
    buys: 18,
    sells: 17,
    tokenSymbol: 'POPCAT',
    tokenName: 'Popcat',
    tokenAddress: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr',
    quote: 'Every limit sell fills right before the 3x wick.',
  },
  {
    wallet: '3nQ5rT7vX9zB2dF4gH6jK8mN1pR3sU5wY7aC9eG2hJ4k',
    displayName: 'SlippageBear',
    floorId: 1,
    realizedPnlUsd: -12_450,
    unrealizedPnlUsd: null,
    buys: 64,
    sells: 63,
    tokenSymbol: 'FARTCOIN',
    tokenName: 'Fartcoin',
    tokenAddress: '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump',
    quote: 'Set 15% slippage by mistake. Basement Wi-Fi is cozy though.',
  },
  {
    wallet: '9tW2yB4dF6hJ8kM1nP3qR5sU7vX9zA2cE4gH6jL8mN1p',
    displayName: 'PaperAcorn',
    floorId: 1,
    realizedPnlUsd: -415,
    unrealizedPnlUsd: 45,
    buys: 9,
    sells: 8,
    tokenSymbol: 'BONK',
    tokenName: 'Bonk',
    tokenAddress: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    quote: 'One decent bounce and I am taking the elevator back to Lobby.',
  },
  {
    wallet: '4cE6gH8jK1mN3pQ5rT7vW9xZ2bD4fG6hJ8kM1nP3qS5t',
    displayName: 'MistyFinch',
    floorId: 1,
    realizedPnlUsd: -2_980,
    unrealizedPnlUsd: -450,
    buys: 22,
    sells: 19,
    tokenSymbol: 'PENGU',
    tokenName: 'Pudgy Penguins',
    tokenAddress: '2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv',
    quote: 'Listening to rain on the skylight while journaling my entries.',
  },

  {
    wallet: '6hJ8kM1nP3qR5sU7vX9zB2cD4eF6gH8jK1mN3pQ5rT7v',
    displayName: 'SproutShiba',
    floorId: 2,
    realizedPnlUsd: 1_120,
    unrealizedPnlUsd: 185,
    buys: 7,
    sells: 5,
    tokenSymbol: 'BONK',
    tokenName: 'Bonk',
    tokenAddress: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    quote: 'First green week on Solana, guarding these gains carefully.',
  },
  {
    wallet: '8mN1pQ3rS5tU7vW9xY2zA4bC6dE8fG1hJ3kM5nP7qR9s',
    displayName: 'CloverBun',
    floorId: 2,
    realizedPnlUsd: 2_180,
    unrealizedPnlUsd: 240,
    buys: 14,
    sells: 11,
    tokenSymbol: 'JUP',
    tokenName: 'Jupiter',
    tokenAddress: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    quote: 'Almost at $2.5K realized. Checking the Trading Floor keycard.',
  },
  {
    wallet: '2bD4fG6hJ8kL1mN3pQ5rS7tU9vW2xY4zA6cE8gH1jK3m',
    displayName: 'FreshMint',
    floorId: 2,
    realizedPnlUsd: 620,
    unrealizedPnlUsd: 65,
    buys: 5,
    sells: 4,
    tokenSymbol: 'PENGU',
    tokenName: 'Pudgy Penguins',
    tokenAddress: '2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv',
    quote: 'Fresh Lobby pass after a clean morning scalp.',
  },
  {
    wallet: '5qR7sU9vW2xY4zB6cD8eF1gH3jK5mN7pQ9rS2tU4vW6x',
    displayName: 'MatchaCat',
    floorId: 2,
    realizedPnlUsd: 910,
    unrealizedPnlUsd: null,
    buys: 11,
    sells: 11,
    tokenSymbol: 'WIF',
    tokenName: 'dogwifhat',
    tokenAddress: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
    quote: 'Small size, tight stops, zero stress.',
  },
  {
    wallet: '9vW2xY4zA6bC8dE1fG3hJ5kL7mN9pQ2rS4tU6vW8xY1z',
    displayName: 'PebbleHog',
    floorId: 2,
    realizedPnlUsd: 1_640,
    unrealizedPnlUsd: 190,
    buys: 9,
    sells: 7,
    tokenSymbol: 'POPCAT',
    tokenName: 'Popcat',
    tokenAddress: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr',
    quote: 'Scalped lunch money on the morning breakout.',
  },

  {
    wallet: '4dF6gH8jK1mN3pQ5rS7tU9vW2xY4zA6bC8dE1fG3hJ5k',
    displayName: 'TrenchFox',
    floorId: 3,
    realizedPnlUsd: 4_620,
    unrealizedPnlUsd: 940,
    buys: 41,
    sells: 37,
    tokenSymbol: 'POPCAT',
    tokenName: 'Popcat',
    tokenAddress: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr',
    quote: 'Rotating cleanly across trending Solana pools all afternoon.',
  },
  {
    wallet: '7gH9jK2mN4pQ6rS8tU1vW3xY5zA7bC9dE2fG4hJ6kM8n',
    displayName: 'TapeReader',
    floorId: 3,
    realizedPnlUsd: 11_420,
    unrealizedPnlUsd: 1_240,
    buys: 58,
    sells: 52,
    tokenSymbol: 'FARTCOIN',
    tokenName: 'Fartcoin',
    tokenAddress: '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump',
    quote: 'Watching 24h pool volume before sizing into the second leg.',
  },
  {
    wallet: '3jK5mN7pQ9rS2tU4vW6xY8zA1bC3dE5fG7hJ9kL2mN4p',
    displayName: 'RaydiumPup',
    floorId: 3,
    realizedPnlUsd: 3_310,
    unrealizedPnlUsd: null,
    buys: 26,
    sells: 25,
    tokenSymbol: 'WIF',
    tokenName: 'dogwifhat',
    tokenAddress: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
    quote: 'Taking partials into strength pays the rent.',
  },
  {
    wallet: '6mN8pQ1rS3tU5vW7xY9zA2bC4dE6fG8hJ1kL3mN5pQ7r',
    displayName: 'CandleHedge',
    floorId: 3,
    realizedPnlUsd: 6_450,
    unrealizedPnlUsd: 520,
    buys: 33,
    sells: 30,
    tokenSymbol: 'BONK',
    tokenName: 'Bonk',
    tokenAddress: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    quote: 'Trimmed into the spike, waiting for the VWAP retest.',
  },
  {
    wallet: '8pQ1rS3tU5vW7xY9zA2bC4dE6fG8hJ1kL3mN5pQ7rS9t',
    displayName: 'JitoFinch',
    floorId: 3,
    realizedPnlUsd: 2_890,
    unrealizedPnlUsd: 210,
    buys: 19,
    sells: 16,
    tokenSymbol: 'JUP',
    tokenName: 'Jupiter',
    tokenAddress: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    quote: 'Freshly promoted from Lobby. Love the terminal hum in here.',
  },

  {
    wallet: '2rS4tU6vW8xY1zA3bC5dE7fG9hJ2kL4mN6pQ8rS1tU3v',
    displayName: 'SkylinePanda',
    floorId: 4,
    realizedPnlUsd: 48_300,
    unrealizedPnlUsd: 6_120,
    buys: 74,
    sells: 69,
    tokenSymbol: 'FARTCOIN',
    tokenName: 'Fartcoin',
    tokenAddress: '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump',
    quote: 'Letting runners breathe while keeping realized PnL locked.',
  },
  {
    wallet: '5tU7vW9xY2zA4bC6dE8fG1hJ3kL5mN7pQ9rS2tU4vW6x',
    displayName: 'BreezeBear',
    floorId: 4,
    realizedPnlUsd: 24_900,
    unrealizedPnlUsd: 3_400,
    buys: 47,
    sells: 42,
    tokenSymbol: 'WIF',
    tokenName: 'dogwifhat',
    tokenAddress: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
    quote: 'Caught the long-tail rotation early and scaled out smoothly.',
  },
  {
    wallet: '9vW1xY3zA5bC7dE9fG2hJ4kL6mN8pQ1rS3tU5vW7xY9z',
    displayName: 'SunsetCat',
    floorId: 4,
    realizedPnlUsd: 79_500,
    unrealizedPnlUsd: null,
    buys: 89,
    sells: 88,
    tokenSymbol: 'POPCAT',
    tokenName: 'Popcat',
    tokenAddress: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr',
    quote: 'One solid cycle away from the Penthouse elevator key.',
  },
  {
    wallet: '3xY5zA7bC9dE2fG4hJ6kL8mN1pQ3rS5tU7vW9xY2zA4b',
    displayName: 'CloudShiba',
    floorId: 4,
    realizedPnlUsd: 16_400,
    unrealizedPnlUsd: 1_950,
    buys: 31,
    sells: 29,
    tokenSymbol: 'PENGU',
    tokenName: 'Pudgy Penguins',
    tokenAddress: '2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv',
    quote: 'View from Sky Deck beats staring at 1m charts.',
  },
  {
    wallet: '6zA8bC1dE3fG5hJ7kL9mN2pQ4rS6tU8vW1xY3zA5bC7d',
    displayName: 'ApricotBun',
    floorId: 4,
    realizedPnlUsd: 62_100,
    unrealizedPnlUsd: 4_800,
    buys: 55,
    sells: 50,
    tokenSymbol: 'BONK',
    tokenName: 'Bonk',
    tokenAddress: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    quote: 'Sizing up only when liquidity depth confirms the move.',
  },

  {
    wallet: '8bC1dE3fG5hJ7kL9mN2pQ4rS6tU8vW1xY3zA5bC7dE9f',
    displayName: 'CrownShiba',
    floorId: 5,
    realizedPnlUsd: 412_500,
    unrealizedPnlUsd: 58_200,
    buys: 118,
    sells: 112,
    tokenSymbol: 'FARTCOIN',
    tokenName: 'Fartcoin',
    tokenAddress: '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump',
    quote: 'Early conviction on long-tail Solana pools pays off.',
  },
  {
    wallet: '4dE6fG8hJ1kL3mN5pQ7rS9tU2vW4xY6zA8bC1dE3fG5h',
    displayName: 'GoldPanda',
    floorId: 5,
    realizedPnlUsd: 268_900,
    unrealizedPnlUsd: 22_400,
    buys: 82,
    sells: 79,
    tokenSymbol: 'WIF',
    tokenName: 'dogwifhat',
    tokenAddress: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
    quote: 'Quiet penthouse morning, sipping espresso above the clouds.',
  },
  {
    wallet: '7fG9hJ2kL4mN6pQ8rS1tU3vW5xY7zA9bC2dE4fG6hJ8k',
    displayName: 'SolWhale',
    floorId: 5,
    realizedPnlUsd: 1_240_000,
    unrealizedPnlUsd: 145_000,
    buys: 145,
    sells: 138,
    tokenSymbol: 'POPCAT',
    tokenName: 'Popcat',
    tokenAddress: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr',
    quote: 'Realized PnL is the only scoreboard that counts.',
  },
  {
    wallet: '2hJ4kL6mN8pQ1rS3tU5vW7xY9zA2bC4dE6fG8hJ1kL3m',
    displayName: 'VelvetCat',
    floorId: 5,
    realizedPnlUsd: 154_200,
    unrealizedPnlUsd: null,
    buys: 67,
    sells: 67,
    tokenSymbol: 'BONK',
    tokenName: 'Bonk',
    tokenAddress: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    quote: 'Flat overnight, all profit realized and banked.',
  },
  {
    wallet: '5kL7mN9pQ2rS4tU6vW8xY1zA3bC5dE7fG9hJ2kL4mN6p',
    displayName: 'ApexBear',
    floorId: 5,
    realizedPnlUsd: 590_400,
    unrealizedPnlUsd: 39_100,
    buys: 93,
    sells: 88,
    tokenSymbol: 'PENGU',
    tokenName: 'Pudgy Penguins',
    tokenAddress: '2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv',
    quote: 'Compound clean setups and stay humble on the penthouse deck.',
  },
];

function createEmptyFloorMap<T>(factory: () => T): Record<FloorId, T> {
  return {
    1: factory(),
    2: factory(),
    3: factory(),
    4: factory(),
    5: factory(),
  };
}

function explorerUrlFor(wallet: string, provided?: string | null): string {
  if (provided && provided.startsWith('https://')) {
    return provided;
  }
  return `https://solscan.io/account/${wallet}`;
}

function buildNpcQuote(
  tokenSymbol: string,
  realizedPnlUsd: number,
  floorId: FloorId,
  isAutomated: boolean,
): string {
  if (isAutomated) {
    return `High-frequency flow on $${tokenSymbol} keeping the books lively.`;
  }
  if (floorId === 1) {
    return realizedPnlUsd < 0
      ? `Took a bruise on $${tokenSymbol}, regrouping in the Basement.`
      : `Small realized slice on $${tokenSymbol}, warming tea in the Basement.`;
  }
  if (floorId === 2) {
    return `Warming up on $${tokenSymbol} in the Lobby.`;
  }
  if (floorId === 3) {
    return `Riding active $${tokenSymbol} swings on the Trading Floor.`;
  }
  if (floorId === 4) {
    return `Booked clean size on $${tokenSymbol} to reach Sky Deck.`;
  }
  return realizedPnlUsd >= 500_000
    ? `Major realized run on $${tokenSymbol} from the Penthouse.`
    : `Six-figure realized play on $${tokenSymbol} up in the Penthouse.`;
}

function summarizeTokenStats(
  realizedPnlUsd: number,
  tokenStats: readonly TokenHighlight[],
): {
  readonly totalBuys: number;
  readonly totalSells: number;
  readonly winRatePct: number | null;
  readonly archetype: TraderArchetype;
} {
  let totalBuys = 0;
  let totalSells = 0;
  let totalBuyUsd = 0;
  let winningTokens = 0;
  let anyTokenAutomated = false;

  for (const row of tokenStats) {
    totalBuys += row.buys;
    totalSells += row.sells;
    if (row.totalBuyUsd !== null && Number.isFinite(row.totalBuyUsd) && row.totalBuyUsd > 0) {
      totalBuyUsd += row.totalBuyUsd;
    }
    if (row.realizedPnlUsd > 0) {
      winningTokens += 1;
    }
    if (row.buys + row.sells > AUTOMATED_TRADE_THRESHOLD) {
      anyTokenAutomated = true;
    }
  }

  const winRatePct = tokenStats.length === 0 ? null : (winningTokens / tokenStats.length) * 100;
  const isAutomated = anyTokenAutomated || totalBuys + totalSells > WALLET_AUTOMATED_TRADE_THRESHOLD;
  const roiPct = computeRoiPct(realizedPnlUsd, totalBuyUsd);
  const archetype = classifyTraderArchetype({
    realizedPnlUsd,
    buys: totalBuys,
    sells: totalSells,
    totalBuyUsd,
    isAutomated,
    roiPct,
  });

  return { totalBuys, totalSells, winRatePct, archetype };
}

function computeFloorStats(
  npcsByFloor: Readonly<Record<FloorId, readonly NpcTrader[]>>,
): Record<FloorId, FloorStats> {
  const stats = createEmptyFloorMap<FloorStats>(() => ({
    totalTraders: 0,
    liveTraders: 0,
    humanTraders: 0,
    botTraders: 0,
    combinedRealizedPnlUsd: 0,
    topTokenSymbol: null,
  }));

  for (const floorId of FLOOR_IDS) {
    const npcs = npcsByFloor[floorId];
    let liveTraders = 0;
    let humanTraders = 0;
    let botTraders = 0;
    let combinedRealizedPnlUsd = 0;
    const liveTokenCounts = new Map<string, number>();

    for (const npc of npcs) {
      combinedRealizedPnlUsd += npc.realizedPnlUsd;
      if (npc.isAutomated) {
        botTraders += 1;
      } else {
        humanTraders += 1;
      }
      if (!npc.isSample) {
        liveTraders += 1;
        liveTokenCounts.set(npc.tokenSymbol, (liveTokenCounts.get(npc.tokenSymbol) ?? 0) + 1);
      }
    }

    let topTokenSymbol: string | null = null;
    if (liveTokenCounts.size > 0) {
      let bestCount = -1;
      for (const [symbol, count] of liveTokenCounts) {
        if (count > bestCount) {
          bestCount = count;
          topTokenSymbol = symbol;
        }
      }
    } else {
      topTokenSymbol = npcs[0]?.tokenSymbol ?? null;
    }

    stats[floorId] = {
      totalTraders: npcs.length,
      liveTraders,
      humanTraders,
      botTraders,
      combinedRealizedPnlUsd,
      topTokenSymbol,
    };
  }

  return stats;
}

function sampleSeedToNpc(seed: SampleTraderSeed): NpcTrader {
  const wallet = parseSolanaAddress(seed.wallet);
  if (!wallet) {
    throw new Error(`Invalid sample Solana address: ${seed.wallet}`);
  }
  const floorId = floorForRealizedPnl(seed.realizedPnlUsd);
  const style = critterStyleForWallet(wallet, seed.realizedPnlUsd, floorId);
  const isAutomated = seed.buys + seed.sells > AUTOMATED_TRADE_THRESHOLD;
  const totalBuyUsd =
    seed.realizedPnlUsd >= 0
      ? Math.max(120, Math.round(seed.realizedPnlUsd * 1.4 + seed.buys * 35))
      : Math.round(Math.abs(seed.realizedPnlUsd) * 2.2);
  const totalSellUsd = seed.sells === 0 ? 0 : Math.max(0, totalBuyUsd + seed.realizedPnlUsd);
  const roiPct = computeRoiPct(seed.realizedPnlUsd, totalBuyUsd);
  const archetype = classifyTraderArchetype({
    realizedPnlUsd: seed.realizedPnlUsd,
    buys: seed.buys,
    sells: seed.sells,
    totalBuyUsd,
    isAutomated,
    roiPct,
  });

  return {
    wallet,
    displayName: seed.displayName,
    floorId,
    realizedPnlUsd: seed.realizedPnlUsd,
    unrealizedPnlUsd: seed.unrealizedPnlUsd,
    totalBuyUsd,
    totalSellUsd,
    avgBuyPriceUsd: null,
    avgSellPriceUsd: null,
    tokenBalance: null,
    roiPct,
    archetype,
    buys: seed.buys,
    sells: seed.sells,
    isAutomated,
    tokenSymbol: seed.tokenSymbol,
    tokenName: seed.tokenName,
    tokenAddress: seed.tokenAddress,
    quote: seed.quote,
    species: style.species,
    accentColor: style.accentColor,
    mood: style.mood,
    seed: style.seed,
    explorerUrl: explorerUrlFor(wallet),
    source: 'sample',
    isSample: true,
  };
}

const SAMPLE_NPCS_BY_FLOOR: Readonly<Record<FloorId, readonly NpcTrader[]>> = (() => {
  const grouped = createEmptyFloorMap<NpcTrader[]>(() => []);
  for (const seed of SAMPLE_TRADER_SEEDS) {
    const npc = sampleSeedToNpc(seed);
    grouped[npc.floorId].push(npc);
  }
  for (const floorId of FLOOR_IDS) {
    grouped[floorId].sort((a, b) =>
      floorId === 1 ? a.realizedPnlUsd - b.realizedPnlUsd : b.realizedPnlUsd - a.realizedPnlUsd,
    );
  }
  return grouped;
})();

const SAMPLE_NPC_BY_WALLET: ReadonlyMap<string, NpcTrader> = (() => {
  const map = new Map<string, NpcTrader>();
  for (const floorId of FLOOR_IDS) {
    for (const npc of SAMPLE_NPCS_BY_FLOOR[floorId]) {
      map.set(npc.wallet, npc);
    }
  }
  return map;
})();

function buildSampleProfile(wallet: SolanaAddress, now: number): {
  profile: WalletProfile;
  tokenStats: readonly TokenHighlight[];
} {
  const sampleNpc = SAMPLE_NPC_BY_WALLET.get(wallet);
  if (sampleNpc) {
    const primaryToken: TokenHighlight = {
      address: sampleNpc.tokenAddress,
      symbol: sampleNpc.tokenSymbol,
      name: sampleNpc.tokenName,
      realizedPnlUsd: sampleNpc.realizedPnlUsd,
      unrealizedPnlUsd: sampleNpc.unrealizedPnlUsd,
      totalBuyUsd: sampleNpc.totalBuyUsd,
      totalSellUsd: sampleNpc.totalSellUsd,
      avgBuyPriceUsd: null,
      avgSellPriceUsd: null,
      buys: sampleNpc.buys,
      sells: sampleNpc.sells,
    };
    const secondaryPool =
      SAMPLE_TRENDING_POOLS.find((pool) => pool.symbol !== sampleNpc.tokenSymbol) ??
      SAMPLE_TRENDING_POOLS[0]!;
    const secondaryPnl =
      sampleNpc.realizedPnlUsd >= 0
        ? -Math.round(Math.max(45, Math.min(2_500, sampleNpc.realizedPnlUsd * 0.08)))
        : Math.round(Math.max(25, Math.min(600, Math.abs(sampleNpc.realizedPnlUsd) * 0.12)));
    const secondaryBuyUsd = Math.max(100, Math.round(Math.abs(secondaryPnl) * 2.5));
    const secondaryToken: TokenHighlight = {
      address: secondaryPool.tokenAddress,
      symbol: secondaryPool.symbol,
      name: secondaryPool.name,
      realizedPnlUsd: secondaryPnl,
      unrealizedPnlUsd: null,
      totalBuyUsd: secondaryBuyUsd,
      totalSellUsd: Math.max(0, secondaryBuyUsd + secondaryPnl),
      avgBuyPriceUsd: null,
      avgSellPriceUsd: null,
      buys: Math.max(1, Math.floor(sampleNpc.buys / 3)),
      sells: Math.max(1, Math.floor(sampleNpc.sells / 3)),
    };
    const sorted = [primaryToken, secondaryToken].sort(
      (a, b) => b.realizedPnlUsd - a.realizedPnlUsd,
    );
    const summary = summarizeTokenStats(sampleNpc.realizedPnlUsd, sorted);
    return {
      profile: {
        wallet,
        displayName: sampleNpc.displayName,
        earnedFloor: sampleNpc.floorId,
        realizedPnlUsd: sampleNpc.realizedPnlUsd,
        unrealizedPnlUsd: sampleNpc.unrealizedPnlUsd ?? 0,
        totalTokensTraded: sorted.length,
        winRatePct: summary.winRatePct,
        totalBuys: summary.totalBuys,
        totalSells: summary.totalSells,
        archetype: summary.archetype,
        topToken: sorted[0] ?? null,
        worstToken: sorted[sorted.length - 1] ?? null,
        species: sampleNpc.species,
        accentColor: sampleNpc.accentColor,
        mood: sampleNpc.mood,
        seed: sampleNpc.seed,
        explorerUrl: sampleNpc.explorerUrl,
        cachedAt: now,
        source: 'sample',
        isSample: true,
      },
      tokenStats: sorted,
    };
  }

  const probeStyle = critterStyleForWallet(wallet, 0, 1);
  const bucket = probeStyle.seed % 5;
  const pnlByBucket = [-1_850, 1_150, 4_250, 31_400, 182_000] as const;
  const realizedPnlUsd = pnlByBucket[bucket] ?? 1_150;
  const earnedFloor = floorForRealizedPnl(realizedPnlUsd);
  const style = critterStyleForWallet(wallet, realizedPnlUsd, earnedFloor);
  const pool =
    SAMPLE_TRENDING_POOLS[style.seed % SAMPLE_TRENDING_POOLS.length] ?? SAMPLE_TRENDING_POOLS[0]!;
  const altPool =
    SAMPLE_TRENDING_POOLS[(style.seed + 2) % SAMPLE_TRENDING_POOLS.length] ??
    SAMPLE_TRENDING_POOLS[1]!;

  const primaryBuyUsd = Math.max(300, Math.round(Math.abs(realizedPnlUsd) * 1.8));
  const primaryToken: TokenHighlight = {
    address: pool.tokenAddress,
    symbol: pool.symbol,
    name: pool.name,
    realizedPnlUsd,
    unrealizedPnlUsd: Math.round(realizedPnlUsd * 0.12),
    totalBuyUsd: primaryBuyUsd,
    totalSellUsd: Math.max(0, primaryBuyUsd + realizedPnlUsd),
    avgBuyPriceUsd: null,
    avgSellPriceUsd: null,
    buys: 8 + (style.seed % 20),
    sells: 6 + (style.seed % 18),
  };
  const secondaryPnl = realizedPnlUsd >= 0 ? -180 : 95;
  const secondaryBuyUsd = Math.max(150, Math.round(Math.abs(secondaryPnl) * 2.4));
  const secondaryToken: TokenHighlight = {
    address: altPool.tokenAddress,
    symbol: altPool.symbol,
    name: altPool.name,
    realizedPnlUsd: secondaryPnl,
    unrealizedPnlUsd: null,
    totalBuyUsd: secondaryBuyUsd,
    totalSellUsd: Math.max(0, secondaryBuyUsd + secondaryPnl),
    avgBuyPriceUsd: null,
    avgSellPriceUsd: null,
    buys: 4,
    sells: 4,
  };
  const sorted = [primaryToken, secondaryToken].sort((a, b) => b.realizedPnlUsd - a.realizedPnlUsd);
  const summary = summarizeTokenStats(realizedPnlUsd, sorted);

  return {
    profile: {
      wallet,
      displayName: shortAddress(wallet),
      earnedFloor,
      realizedPnlUsd,
      unrealizedPnlUsd: Math.round(realizedPnlUsd * 0.12),
      totalTokensTraded: sorted.length,
      winRatePct: summary.winRatePct,
      totalBuys: summary.totalBuys,
      totalSells: summary.totalSells,
      archetype: summary.archetype,
      topToken: sorted[0] ?? null,
      worstToken: sorted[sorted.length - 1] ?? null,
      species: style.species,
      accentColor: style.accentColor,
      mood: style.mood,
      seed: style.seed,
      explorerUrl: explorerUrlFor(wallet),
      cachedAt: now,
      source: 'sample',
      isSample: true,
    },
    tokenStats: sorted,
  };
}

function buildSampleDetail(
  profile: WalletProfile,
  tokenStats: readonly TokenHighlight[],
  now: number,
): WalletDetail {
  return {
    profile,
    totalBalanceUsd: 0,
    totalHoldings: 0,
    balances: [],
    tokenStats,
    recentSwaps: [],
    cachedAt: now,
  };
}

function isExcludedBaseToken(address: string, symbol: string): boolean {
  if (EXCLUDED_MINTS.has(address)) {
    return true;
  }
  return EXCLUDED_SYMBOLS.has(symbol.trim().toUpperCase());
}

function stripNetworkPrefix(id: string): string {
  const idx = id.indexOf('_');
  return idx >= 0 ? id.slice(idx + 1) : id;
}

function buildPresets(
  npcsByFloor: Readonly<Record<FloorId, readonly NpcTrader[]>>,
): FloorsResponse['presets'] {
  const pickForFloor = (floorId: FloorId): NpcTrader | null => {
    const floorNpcs = npcsByFloor[floorId];
    const liveHuman = floorNpcs.find((npc) => npc.source === 'live-coingecko' && !npc.isAutomated);
    if (liveHuman) {
      return liveHuman;
    }
    const liveAny = floorNpcs.find((npc) => npc.source === 'live-coingecko');
    if (liveAny) {
      return liveAny;
    }
    return floorNpcs[0] ?? SAMPLE_NPCS_BY_FLOOR[floorId][0] ?? null;
  };

  const presetFloors: readonly FloorId[] = [5, 4, 3, 1];
  const presets: {
    readonly label: string;
    readonly wallet: SolanaAddress;
    readonly floorHint: FloorId;
  }[] = [];

  for (const floorId of presetFloors) {
    const chosen = pickForFloor(floorId);
    if (!chosen) {
      continue;
    }
    const floor = FLOORS[floorId];
    presets.push({
      label: chosen.isSample ? `${floor.name} · Demo` : floor.name,
      wallet: chosen.wallet,
      floorHint: floorId,
    });
  }

  return presets;
}

interface CachedProfileEntry {
  readonly profile: WalletProfile;
  readonly tokenStats: readonly TokenHighlight[];
  readonly expiresAt: number;
}

interface CachedDetailEntry {
  readonly detail: WalletDetail;
  readonly expiresAt: number;
}

interface CachedTokenSpotlightEntry {
  readonly spotlight: TokenSpotlightResponse;
  readonly expiresAt: number;
}

interface SeedState {
  readonly npcsByFloor: Readonly<Record<FloorId, readonly NpcTrader[]>>;
  readonly floorStats: Readonly<Record<FloorId, FloorStats>>;
  readonly trendingPools: readonly TrendingPoolSummary[];
  readonly seededAt: number;
  readonly source: TraderSource;
}

function parseTopTraderToNpc(
  trader: ParsedTopTrader,
  token: { readonly tokenAddress: string; readonly symbol: string; readonly name: string },
): NpcTrader | null {
  const wallet = parseSolanaAddress(trader.address);
  if (!wallet) {
    return null;
  }
  const realizedPnlUsd = trader.realized_pnl_usd ?? 0;
  const unrealizedPnlUsd = trader.unrealized_pnl_usd ?? null;
  const totalBuyUsd = trader.total_buy_usd ?? 0;
  const totalSellUsd = trader.total_sell_usd ?? 0;
  const avgBuyPriceUsd = trader.average_buy_price_usd ?? null;
  const avgSellPriceUsd = trader.average_sell_price_usd ?? null;
  const tokenBalance = trader.token_balance ?? null;
  const buys = trader.total_buy_count ?? 0;
  if (buys <= 0) {
    return null;
  }
  const sells = trader.total_sell_count ?? 0;
  const isAutomated = buys + sells > AUTOMATED_TRADE_THRESHOLD;
  const roiPct = computeRoiPct(realizedPnlUsd, totalBuyUsd);
  const archetype = classifyTraderArchetype({
    realizedPnlUsd,
    buys,
    sells,
    totalBuyUsd,
    isAutomated,
    roiPct,
  });
  const floorId = floorForRealizedPnl(realizedPnlUsd);
  const style = critterStyleForWallet(wallet, realizedPnlUsd, floorId);
  const label = trader.label?.trim();
  const displayName =
    label && !/^wallet\s*\d+$/i.test(label) ? label.slice(0, 20) : shortAddress(wallet);

  return {
    wallet,
    displayName,
    floorId,
    realizedPnlUsd,
    unrealizedPnlUsd,
    totalBuyUsd,
    totalSellUsd,
    avgBuyPriceUsd,
    avgSellPriceUsd,
    tokenBalance,
    roiPct,
    archetype,
    buys,
    sells,
    isAutomated,
    tokenSymbol: token.symbol,
    tokenName: token.name,
    tokenAddress: token.tokenAddress,
    quote: buildNpcQuote(token.symbol, realizedPnlUsd, floorId, isAutomated),
    species: style.species,
    accentColor: style.accentColor,
    mood: style.mood,
    seed: style.seed,
    explorerUrl: explorerUrlFor(wallet, trader.explorer_url),
    source: 'live-coingecko',
    isSample: false,
  };
}

function countTradersByFloor(traders: readonly NpcTrader[]): Record<FloorId, number> {
  const counts = createEmptyFloorMap<number>(() => 0);
  for (const trader of traders) {
    counts[trader.floorId] += 1;
  }
  return counts;
}

function buildSampleTokenSpotlight(
  tokenAddress: SolanaAddress,
  now: number,
  trendingMeta: TrendingPoolSummary | null,
): TokenSpotlightResponse {
  const poolMeta =
    trendingMeta ?? SAMPLE_TRENDING_POOLS.find((pool) => pool.tokenAddress === tokenAddress) ?? null;
  const symbol = poolMeta?.symbol ?? shortAddress(tokenAddress);
  const name = poolMeta?.name ?? symbol;
  const priceChange24hPct = poolMeta?.priceChange24hPct ?? null;
  const volume24hUsd = poolMeta?.volume24hUsd ?? null;

  const allSampleNpcs = FLOOR_IDS.flatMap((floorId) => SAMPLE_NPCS_BY_FLOOR[floorId]);
  const exactMatches = allSampleNpcs.filter((npc) => npc.tokenAddress === tokenAddress);
  const rawTraders =
    exactMatches.length > 0
      ? exactMatches
      : FLOOR_IDS.flatMap((floorId) => SAMPLE_NPCS_BY_FLOOR[floorId].slice(0, 2)).map((npc) => ({
          ...npc,
          tokenAddress,
          tokenSymbol: symbol,
          tokenName: name,
          quote: buildNpcQuote(symbol, npc.realizedPnlUsd, npc.floorId, npc.isAutomated),
        }));
  const traders = [...rawTraders].sort((a, b) => b.realizedPnlUsd - a.realizedPnlUsd);

  return {
    tokenAddress,
    symbol,
    name,
    priceUsd: null,
    priceChange24hPct,
    volume24hUsd,
    traders,
    countsByFloor: countTradersByFloor(traders),
    combinedRealizedPnlUsd: traders.reduce((sum, trader) => sum + trader.realizedPnlUsd, 0),
    source: 'sample',
    cachedAt: now,
  };
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface CoinGeckoServiceOptions {
  readonly apiKey?: string;
  readonly maxCredits?: number;
  readonly maxTrendingTokens?: number;
  readonly seedConcurrency?: number;
  readonly fetchFn?: FetchLike;
  readonly nowFn?: () => number;
  readonly baseUrl?: string;
}

export interface CoinGeckoServiceStats {
  readonly mode: 'live' | 'sample';
  readonly creditsSpent: number;
  readonly maxCredits: number;
  readonly cachedProfiles: number;
  readonly cachedDetails: number;
  readonly cachedTokens: number;
  readonly seededAt: number;
}

export interface CoinGeckoService {
  getFloorsSnapshot(): Promise<FloorsResponse>;
  refreshSeed(): Promise<FloorsResponse>;
  lookupWalletProfile(wallet: SolanaAddress): Promise<WalletProfile>;
  lookupWalletDetail(wallet: SolanaAddress): Promise<WalletDetail>;
  lookupTokenSpotlight(tokenAddress: SolanaAddress): Promise<TokenSpotlightResponse>;
  getStats(): CoinGeckoServiceStats;
}

type FetchOutcome =
  | { readonly ok: true; readonly data: unknown }
  | { readonly ok: false; readonly reason: 'not_found' | 'credit_cap' | 'no_api_key' | 'error'; readonly status?: number };

export function createCoinGeckoService(options: CoinGeckoServiceOptions = {}): CoinGeckoService {
  const apiKey = (options.apiKey ?? '').trim();
  const maxCredits =
    typeof options.maxCredits === 'number' && Number.isFinite(options.maxCredits) && options.maxCredits >= 0
      ? Math.floor(options.maxCredits)
      : DEFAULT_MAX_CREDITS;
  const maxTrendingTokens =
    typeof options.maxTrendingTokens === 'number' &&
    Number.isFinite(options.maxTrendingTokens) &&
    options.maxTrendingTokens > 0
      ? Math.min(40, Math.floor(options.maxTrendingTokens))
      : MAX_TRENDING_TOKENS;
  const seedConcurrency =
    typeof options.seedConcurrency === 'number' &&
    Number.isFinite(options.seedConcurrency) &&
    options.seedConcurrency > 0
      ? Math.min(10, Math.floor(options.seedConcurrency))
      : DEFAULT_SEED_CONCURRENCY;
  const fetchFn: FetchLike = options.fetchFn ?? fetch;
  const nowFn: () => number = options.nowFn ?? (() => Date.now());
  const baseUrl = (options.baseUrl ?? COINGECKO_BASE_URL).replace(/\/+$/, '');

  let creditsSpent = 0;
  let seedState: SeedState | null = null;
  let seedInFlight: Promise<SeedState> | null = null;

  const profileCache = new Map<string, CachedProfileEntry>();
  const detailCache = new Map<string, CachedDetailEntry>();
  const tokenCache = new Map<string, CachedTokenSpotlightEntry>();

  function buildSampleSeedState(now: number): SeedState {
    const npcsByFloor = createEmptyFloorMap<readonly NpcTrader[]>(() => []);
    for (const floorId of FLOOR_IDS) {
      npcsByFloor[floorId] = SAMPLE_NPCS_BY_FLOOR[floorId].slice(0, MIN_NPCS_PER_FLOOR);
    }
    return {
      npcsByFloor,
      floorStats: computeFloorStats(npcsByFloor),
      trendingPools: SAMPLE_TRENDING_POOLS,
      seededAt: now,
      source: 'sample',
    };
  }

  async function requestJson(pathWithQuery: string): Promise<FetchOutcome> {
    if (!apiKey) {
      return { ok: false, reason: 'no_api_key' };
    }
    if (creditsSpent >= maxCredits) {
      return { ok: false, reason: 'credit_cap' };
    }

    creditsSpent += 1;
    try {
      const response = await fetchFn(`${baseUrl}${pathWithQuery}`, {
        method: 'GET',
        headers: {
          accept: 'application/json',
          'x-cg-pro-api-key': apiKey,
        },
      });
      if (response.status === 404) {
        return { ok: false, reason: 'not_found', status: 404 };
      }
      if (!response.ok) {
        return { ok: false, reason: 'error', status: response.status };
      }
      const data: unknown = await response.json();
      return { ok: true, data };
    } catch {
      return { ok: false, reason: 'error' };
    }
  }

  function extractTrendingTokens(raw: unknown): TrendingPoolSummary[] {
    if (!raw || typeof raw !== 'object') {
      return [];
    }
    const rawObj = raw as { data?: unknown; included?: unknown };
    const pools = Array.isArray(rawObj.data) ? rawObj.data : [];
    const included = Array.isArray(rawObj.included) ? rawObj.included : [];

    const tokenMetaById = new Map<string, { address: string; symbol: string; name: string }>();
    for (const item of included) {
      if (!item || typeof item !== 'object') {
        continue;
      }
      const entry = item as {
        id?: unknown;
        type?: unknown;
        attributes?: { address?: unknown; name?: unknown; symbol?: unknown };
      };
      if (typeof entry.id !== 'string') {
        continue;
      }
      if (typeof entry.type === 'string' && entry.type !== 'token') {
        continue;
      }
      const attrs = entry.attributes && typeof entry.attributes === 'object' ? entry.attributes : null;
      const address = parseOptionalStr(attrs?.address) ?? stripNetworkPrefix(entry.id);
      const symbol = (parseOptionalStr(attrs?.symbol) ?? '').trim();
      const name = (parseOptionalStr(attrs?.name) ?? symbol).trim();
      if (address) {
        tokenMetaById.set(entry.id, {
          address,
          symbol: symbol || shortAddress(address),
          name: name || symbol || shortAddress(address),
        });
      }
    }

    const seenMints = new Set<string>();
    const results: TrendingPoolSummary[] = [];

    for (const pool of pools) {
      if (results.length >= maxTrendingTokens) {
        break;
      }
      if (!pool || typeof pool !== 'object') {
        continue;
      }
      const poolObj = pool as {
        attributes?: {
          name?: unknown;
          price_change_percentage?: { h24?: unknown };
          volume_usd?: { h24?: unknown };
        };
        relationships?: {
          base_token?: { data?: { id?: unknown } | null };
        };
      };
      const baseTokenId = parseOptionalStr(poolObj.relationships?.base_token?.data?.id);
      if (!baseTokenId) {
        continue;
      }
      const includedToken = tokenMetaById.get(baseTokenId);
      const tokenAddress = includedToken?.address ?? stripNetworkPrefix(baseTokenId);
      if (!tokenAddress || seenMints.has(tokenAddress)) {
        continue;
      }

      const poolName = parseOptionalStr(poolObj.attributes?.name) ?? '';
      const poolNameBase = poolName.split('/')[0]?.trim() ?? '';
      const symbol = includedToken?.symbol ?? (poolNameBase || shortAddress(tokenAddress));
      const name = includedToken?.name ?? symbol;

      if (isExcludedBaseToken(tokenAddress, symbol)) {
        continue;
      }

      seenMints.add(tokenAddress);
      results.push({
        tokenAddress,
        symbol,
        name,
        priceChange24hPct: parseFiniteNum(poolObj.attributes?.price_change_percentage?.h24) ?? 0,
        volume24hUsd: parseFiniteNum(poolObj.attributes?.volume_usd?.h24) ?? 0,
      });
    }

    return results;
  }

  function composeFloorRosters(liveNpcs: readonly NpcTrader[]): Record<FloorId, readonly NpcTrader[]> {
    const grouped = createEmptyFloorMap<NpcTrader[]>(() => []);
    for (const npc of liveNpcs) {
      grouped[npc.floorId].push(npc);
    }

    const finalByFloor = createEmptyFloorMap<readonly NpcTrader[]>(() => []);
    for (const floorId of FLOOR_IDS) {
      const floorLive = grouped[floorId];
      const humans = floorLive
        .filter((npc) => !npc.isAutomated)
        .sort((a, b) =>
          floorId === 1 ? a.realizedPnlUsd - b.realizedPnlUsd : b.realizedPnlUsd - a.realizedPnlUsd,
        );
      const bots = floorLive
        .filter((npc) => npc.isAutomated)
        .sort((a, b) =>
          floorId === 1 ? a.realizedPnlUsd - b.realizedPnlUsd : b.realizedPnlUsd - a.realizedPnlUsd,
        );

      const selected: NpcTrader[] = [...humans, ...bots].slice(0, MAX_NPCS_PER_FLOOR);
      if (selected.length < MIN_NPCS_PER_FLOOR) {
        const usedWallets = new Set<string>(selected.map((npc) => npc.wallet));
        for (const sample of SAMPLE_NPCS_BY_FLOOR[floorId]) {
          if (selected.length >= MIN_NPCS_PER_FLOOR) {
            break;
          }
          if (!usedWallets.has(sample.wallet)) {
            selected.push(sample);
            usedWallets.add(sample.wallet);
          }
        }
      }
      finalByFloor[floorId] = selected;
    }

    return finalByFloor;
  }

  async function runSeed(): Promise<SeedState> {
    const now = nowFn();
    if (!apiKey) {
      const sampleState = buildSampleSeedState(now);
      seedState = sampleState;
      return sampleState;
    }

    const pageRequests: Promise<FetchOutcome>[] = [
      requestJson('/onchain/networks/solana/trending_pools?page=1&include=base_token'),
    ];
    if (maxTrendingTokens > 20) {
      pageRequests.push(
        requestJson('/onchain/networks/solana/trending_pools?page=2&include=base_token'),
      );
    }
    const pageOutcomes = await Promise.all(pageRequests);
    if (pageOutcomes.every((outcome) => !outcome.ok)) {
      if (seedState) {
        return seedState;
      }
      const fallback = buildSampleSeedState(now);
      seedState = fallback;
      return fallback;
    }

    const seenSeedMints = new Set<string>();
    const trendingPools: TrendingPoolSummary[] = [];
    for (const outcome of pageOutcomes) {
      if (!outcome.ok) {
        continue;
      }
      for (const token of extractTrendingTokens(outcome.data)) {
        if (trendingPools.length >= maxTrendingTokens) {
          break;
        }
        if (seenSeedMints.has(token.tokenAddress)) {
          continue;
        }
        seenSeedMints.add(token.tokenAddress);
        trendingPools.push(token);
      }
    }
    if (trendingPools.length === 0) {
      if (seedState) {
        return seedState;
      }
      const fallback = buildSampleSeedState(now);
      seedState = fallback;
      return fallback;
    }

    const liveByWallet = new Map<string, NpcTrader>();

    for (let i = 0; i < trendingPools.length; i += seedConcurrency) {
      if (creditsSpent >= maxCredits) {
        break;
      }
      const batch = trendingPools.slice(i, i + seedConcurrency);
      const batchResults = await Promise.all(
        batch.map(async (token) => {
          const outcome = await requestJson(
            `/onchain/networks/solana/tokens/${encodeURIComponent(token.tokenAddress)}/top_traders?traders=50&sort=realized_pnl_usd_desc`,
          );
          return { token, outcome };
        }),
      );

      for (const { token, outcome: tradersOutcome } of batchResults) {
        if (!tradersOutcome.ok) {
          continue;
        }

        const traders = parseTopTradersPayload(tradersOutcome.data);
        for (const trader of traders) {
          const candidate = parseTopTraderToNpc(trader, token);
          if (!candidate) {
            continue;
          }

          const existing = liveByWallet.get(candidate.wallet);
          if (!existing || Math.abs(candidate.realizedPnlUsd) > Math.abs(existing.realizedPnlUsd)) {
            liveByWallet.set(candidate.wallet, candidate);
          }
        }
      }
    }

    const liveNpcs = Array.from(liveByWallet.values());
    const hasLive = liveNpcs.length > 0;
    const npcsByFloor = composeFloorRosters(liveNpcs);
    const nextState: SeedState = {
      npcsByFloor,
      floorStats: computeFloorStats(npcsByFloor),
      trendingPools,
      seededAt: nowFn(),
      source: hasLive ? 'live-coingecko' : 'sample',
    };
    seedState = nextState;
    return nextState;
  }

  async function refreshSeed(): Promise<FloorsResponse> {
    if (!seedInFlight) {
      seedInFlight = runSeed().finally(() => {
        seedInFlight = null;
      });
    }
    const state = await seedInFlight;
    return toFloorsResponse(state);
  }

  function toFloorsResponse(state: SeedState): FloorsResponse {
    return {
      floors: FLOOR_IDS.map((id) => FLOORS[id]),
      npcsByFloor: state.npcsByFloor,
      floorStats: state.floorStats,
      trendingPools: state.trendingPools,
      seededAt: state.seededAt,
      source: state.source,
      presets: buildPresets(state.npcsByFloor),
    };
  }

  async function getFloorsSnapshot(): Promise<FloorsResponse> {
    const now = nowFn();
    if (!seedState || now - seedState.seededAt >= SEED_REFRESH_INTERVAL_MS) {
      if (!seedInFlight) {
        seedInFlight = runSeed().finally(() => {
          seedInFlight = null;
        });
      }
      const state = await seedInFlight;
      return toFloorsResponse(state);
    }
    return toFloorsResponse(seedState);
  }

  function getCachedProfileEntry(wallet: SolanaAddress, now: number): CachedProfileEntry | null {
    const entry = profileCache.get(wallet);
    if (!entry) {
      return null;
    }
    if (now >= entry.expiresAt) {
      profileCache.delete(wallet);
      return null;
    }
    return entry;
  }

  function getCachedDetailEntry(wallet: SolanaAddress, now: number): CachedDetailEntry | null {
    const entry = detailCache.get(wallet);
    if (!entry) {
      return null;
    }
    if (now >= entry.expiresAt) {
      detailCache.delete(wallet);
      return null;
    }
    return entry;
  }

  async function fetchProfileEntry(wallet: SolanaAddress): Promise<CachedProfileEntry> {
    const now = nowFn();
    const cached = getCachedProfileEntry(wallet, now);
    if (cached) {
      return cached;
    }

    if (SAMPLE_NPC_BY_WALLET.has(wallet)) {
      const sample = buildSampleProfile(wallet, now);
      const entry: CachedProfileEntry = {
        profile: sample.profile,
        tokenStats: sample.tokenStats,
        expiresAt: now + CACHE_TTL_MS,
      };
      profileCache.set(wallet, entry);
      return entry;
    }

    if (!apiKey) {
      const sample = buildSampleProfile(wallet, now);
      const entry: CachedProfileEntry = {
        profile: sample.profile,
        tokenStats: sample.tokenStats,
        expiresAt: now + CACHE_TTL_MS,
      };
      profileCache.set(wallet, entry);
      return entry;
    }

    const outcome = await requestJson(
      `/onchain/wallets/${encodeURIComponent(wallet)}/pnl?networks=solana`,
    );

    if (!outcome.ok) {
      if (outcome.reason === 'not_found') {
        const earnedFloor = floorForRealizedPnl(0);
        const style = critterStyleForWallet(wallet, 0, earnedFloor);
        const summary = summarizeTokenStats(0, []);
        const zeroProfile: WalletProfile = {
          wallet,
          displayName: shortAddress(wallet),
          earnedFloor,
          realizedPnlUsd: 0,
          unrealizedPnlUsd: 0,
          totalTokensTraded: 0,
          winRatePct: summary.winRatePct,
          totalBuys: summary.totalBuys,
          totalSells: summary.totalSells,
          archetype: summary.archetype,
          topToken: null,
          worstToken: null,
          species: style.species,
          accentColor: style.accentColor,
          mood: style.mood,
          seed: style.seed,
          explorerUrl: explorerUrlFor(wallet),
          cachedAt: now,
          source: 'live-coingecko',
          isSample: false,
        };
        const entry: CachedProfileEntry = {
          profile: zeroProfile,
          tokenStats: [],
          expiresAt: now + CACHE_TTL_MS,
        };
        profileCache.set(wallet, entry);
        return entry;
      }

      const sample = buildSampleProfile(wallet, now);
      return {
        profile: sample.profile,
        tokenStats: sample.tokenStats,
        expiresAt: now,
      };
    }

    const parsed = walletPnlResponseSchema.safeParse(outcome.data);
    const attrs = parsed.success ? parsed.data.data?.attributes : undefined;
    const solanaNet = attrs?.networks?.find((net) => net.network === 'solana');
    const rawRealizedPnlUsd =
      attrs?.total_realized_pnl_usd ?? solanaNet?.realized_pnl_usd ?? 0;
    const unrealizedPnlUsd =
      attrs?.total_unrealized_pnl_usd ?? solanaNet?.unrealized_pnl_usd ?? 0;

    const rawStats = attrs?.token_stats ?? [];
    const allSolanaStats: TokenHighlight[] = rawStats
      .filter((row) => !row.network || row.network === 'solana')
      .map((row) => {
        const address = row.address ?? '';
        const symbol = (row.symbol ?? '').trim() || (address ? shortAddress(address) : 'TOKEN');
        const name = (row.name ?? '').trim() || symbol;
        return {
          address,
          symbol,
          name,
          realizedPnlUsd: row.realized_pnl_usd ?? 0,
          unrealizedPnlUsd: row.unrealized_pnl_usd ?? null,
          totalBuyUsd: row.total_buy_usd ?? null,
          totalSellUsd: row.total_sell_usd ?? null,
          avgBuyPriceUsd: row.average_buy_price_usd ?? null,
          avgSellPriceUsd: row.average_sell_price_usd ?? null,
          buys: row.total_buy_count ?? 0,
          sells: row.total_sell_count ?? 0,
        };
      });

    const zeroBuyPnlSum = allSolanaStats
      .filter((row) => row.buys <= 0)
      .reduce((sum, row) => sum + row.realizedPnlUsd, 0);

    const tokenStats = allSolanaStats
      .filter((row) => row.buys > 0)
      .sort((a, b) => b.realizedPnlUsd - a.realizedPnlUsd);

    const totalTokensTraded = attrs?.total_tokens ?? solanaNet?.tokens ?? allSolanaStats.length;
    const realizedPnlUsd =
      allSolanaStats.length > 0 && totalTokensTraded <= allSolanaStats.length
        ? tokenStats.reduce((sum, row) => sum + row.realizedPnlUsd, 0)
        : rawRealizedPnlUsd - zeroBuyPnlSum;

    const topToken = tokenStats[0] ?? null;
    const worstToken = tokenStats.length > 0 ? (tokenStats[tokenStats.length - 1] ?? null) : null;
    const summary = summarizeTokenStats(realizedPnlUsd, tokenStats);
    const earnedFloor = floorForRealizedPnl(realizedPnlUsd);
    const style = critterStyleForWallet(wallet, realizedPnlUsd, earnedFloor);

    const profile: WalletProfile = {
      wallet,
      displayName: shortAddress(wallet),
      earnedFloor,
      realizedPnlUsd,
      unrealizedPnlUsd,
      totalTokensTraded,
      winRatePct: summary.winRatePct,
      totalBuys: summary.totalBuys,
      totalSells: summary.totalSells,
      archetype: summary.archetype,
      topToken,
      worstToken,
      species: style.species,
      accentColor: style.accentColor,
      mood: style.mood,
      seed: style.seed,
      explorerUrl: explorerUrlFor(wallet),
      cachedAt: now,
      source: 'live-coingecko',
      isSample: false,
    };

    const entry: CachedProfileEntry = {
      profile,
      tokenStats,
      expiresAt: now + CACHE_TTL_MS,
    };
    profileCache.set(wallet, entry);
    return entry;
  }

  async function lookupWalletProfile(wallet: SolanaAddress): Promise<WalletProfile> {
    const entry = await fetchProfileEntry(wallet);
    return entry.profile;
  }

  async function lookupWalletDetail(wallet: SolanaAddress): Promise<WalletDetail> {
    const now = nowFn();
    const cachedDetail = getCachedDetailEntry(wallet, now);
    if (cachedDetail) {
      return cachedDetail.detail;
    }

    const profileEntry = await fetchProfileEntry(wallet);

    if (SAMPLE_NPC_BY_WALLET.has(wallet) || !apiKey || profileEntry.profile.source === 'sample') {
      const sampleDetail = buildSampleDetail(profileEntry.profile, profileEntry.tokenStats, now);
      if (SAMPLE_NPC_BY_WALLET.has(wallet) || !apiKey) {
        detailCache.set(wallet, { detail: sampleDetail, expiresAt: now + CACHE_TTL_MS });
      }
      return sampleDetail;
    }

    if (creditsSpent >= maxCredits) {
      return buildSampleDetail(profileEntry.profile, profileEntry.tokenStats, now);
    }

    const [balancesOutcome, tradesOutcome] = await Promise.all([
      requestJson(`/onchain/wallets/${encodeURIComponent(wallet)}/balances?networks=solana`),
      requestJson(
        `/onchain/networks/solana/wallets/${encodeURIComponent(wallet)}/trades?per_page=15`,
      ),
    ]);

    let totalBalanceUsd = 0;
    let totalHoldings = 0;
    let balances: WalletBalanceRow[] = [];

    if (balancesOutcome.ok) {
      const parsed = walletBalancesResponseSchema.safeParse(balancesOutcome.data);
      const attrs = parsed.success ? parsed.data.data?.attributes : undefined;
      const rawBalances = attrs?.balances ?? [];
      balances = rawBalances
        .filter((row) => !row.network || row.network === 'solana')
        .map((row) => {
          const address = row.address ?? '';
          const symbol = (row.symbol ?? '').trim() || (address ? shortAddress(address) : 'TOKEN');
          const name = (row.name ?? '').trim() || symbol;
          return {
            address,
            symbol,
            name,
            balance: row.balance ?? 0,
            valueUsd: row.value_usd ?? 0,
            priceUsd: row.price_usd ?? 0,
            h24ChangePct: row.h24_price_change_percentage ?? null,
          };
        })
        .sort((a, b) => b.valueUsd - a.valueUsd);
      totalBalanceUsd =
        attrs?.total_value_usd ?? balances.reduce((sum, item) => sum + item.valueUsd, 0);
      totalHoldings = attrs?.total_holdings ?? balances.length;
    }

    let recentSwaps: WalletSwapRow[] = [];
    if (tradesOutcome.ok) {
      const parsed = walletTradesResponseSchema.safeParse(tradesOutcome.data);
      const rawTrades = parsed.success ? (parsed.data.data ?? []) : [];
      recentSwaps = rawTrades
        .map((row) => {
          const attrs = row.attributes;
          if (!attrs) {
            return null;
          }
          const kind: 'buy' | 'sell' = attrs.kind === 'sell' ? 'sell' : 'buy';
          return {
            txHash: attrs.tx_hash ?? '',
            timestamp: attrs.block_timestamp ?? new Date(now).toISOString(),
            kind,
            poolDex: attrs.pool_dex ?? 'solana',
            volumeUsd: attrs.volume_in_usd ?? 0,
            fromTokenAddress: attrs.from_token_address ?? '',
            toTokenAddress: attrs.to_token_address ?? '',
            fromAmount: attrs.from_token_amount ?? 0,
            toAmount: attrs.to_token_amount ?? 0,
          };
        })
        .filter((swap): swap is WalletSwapRow => swap !== null);
    }

    const detail: WalletDetail = {
      profile: profileEntry.profile,
      totalBalanceUsd,
      totalHoldings,
      balances,
      tokenStats: profileEntry.tokenStats,
      recentSwaps,
      cachedAt: now,
    };

    const shouldCache =
      balancesOutcome.ok ||
      balancesOutcome.reason === 'not_found' ||
      tradesOutcome.ok ||
      tradesOutcome.reason === 'not_found';

    if (shouldCache) {
      detailCache.set(wallet, { detail, expiresAt: now + CACHE_TTL_MS });
    }
    return detail;
  }

  function getCachedTokenSpotlightEntry(
    tokenAddress: SolanaAddress,
    now: number,
  ): CachedTokenSpotlightEntry | null {
    const entry = tokenCache.get(tokenAddress);
    if (!entry) {
      return null;
    }
    if (now >= entry.expiresAt) {
      tokenCache.delete(tokenAddress);
      return null;
    }
    return entry;
  }

  async function lookupTokenSpotlight(
    tokenAddress: SolanaAddress,
  ): Promise<TokenSpotlightResponse> {
    const now = nowFn();
    const cached = getCachedTokenSpotlightEntry(tokenAddress, now);
    if (cached) {
      return cached.spotlight;
    }

    const trendingMeta =
      seedState?.trendingPools.find((pool) => pool.tokenAddress === tokenAddress) ?? null;

    if (!apiKey) {
      const sampleSpotlight = buildSampleTokenSpotlight(tokenAddress, now, trendingMeta);
      tokenCache.set(tokenAddress, {
        spotlight: sampleSpotlight,
        expiresAt: now + CACHE_TTL_MS,
      });
      return sampleSpotlight;
    }

    if (creditsSpent >= maxCredits) {
      return buildSampleTokenSpotlight(tokenAddress, now, trendingMeta);
    }

    const encodedAddress = encodeURIComponent(tokenAddress);
    const [tradersOutcome, tokenInfoOutcome] = await Promise.all([
      requestJson(
        `/onchain/networks/solana/tokens/${encodedAddress}/top_traders?traders=50&sort=realized_pnl_usd_desc`,
      ),
      trendingMeta
        ? Promise.resolve<FetchOutcome | null>(null)
        : requestJson(`/onchain/networks/solana/tokens/${encodedAddress}`),
    ]);

    let symbol = trendingMeta?.symbol ?? '';
    let name = trendingMeta?.name ?? '';
    let priceUsd: number | null = null;
    const priceChange24hPct: number | null = trendingMeta?.priceChange24hPct ?? null;
    let volume24hUsd: number | null = trendingMeta?.volume24hUsd ?? null;

    if (tokenInfoOutcome?.ok) {
      const parsedInfo = tokenInfoResponseSchema.safeParse(tokenInfoOutcome.data);
      const attrs = parsedInfo.success ? parsedInfo.data.data?.attributes : undefined;
      if (attrs) {
        const fetchedSymbol = attrs.symbol?.trim();
        const fetchedName = attrs.name?.trim();
        if (fetchedSymbol) {
          symbol = fetchedSymbol;
        }
        if (fetchedName) {
          name = fetchedName;
        }
        if (attrs.price_usd !== undefined && attrs.price_usd !== null) {
          priceUsd = attrs.price_usd;
        }
        if (volume24hUsd === null && attrs.volume_usd?.h24 !== undefined) {
          volume24hUsd = attrs.volume_usd.h24;
        }
      }
    }

    const resolvedSymbol = symbol || shortAddress(tokenAddress);
    const resolvedName = name || resolvedSymbol;

    if (!tradersOutcome.ok) {
      if (tradersOutcome.reason === 'not_found') {
        const emptySpotlight: TokenSpotlightResponse = {
          tokenAddress,
          symbol: resolvedSymbol,
          name: resolvedName,
          priceUsd,
          priceChange24hPct,
          volume24hUsd,
          traders: [],
          countsByFloor: createEmptyFloorMap<number>(() => 0),
          combinedRealizedPnlUsd: 0,
          source: 'live-coingecko',
          cachedAt: now,
        };
        tokenCache.set(tokenAddress, {
          spotlight: emptySpotlight,
          expiresAt: now + CACHE_TTL_MS,
        });
        return emptySpotlight;
      }
      return buildSampleTokenSpotlight(tokenAddress, now, trendingMeta);
    }

    const rawTraders = parseTopTradersPayload(tradersOutcome.data);
    const byWallet = new Map<string, NpcTrader>();
    for (const rawTrader of rawTraders) {
      const npc = parseTopTraderToNpc(rawTrader, {
        tokenAddress,
        symbol: resolvedSymbol,
        name: resolvedName,
      });
      if (!npc) {
        continue;
      }
      const existing = byWallet.get(npc.wallet);
      if (!existing || Math.abs(npc.realizedPnlUsd) > Math.abs(existing.realizedPnlUsd)) {
        byWallet.set(npc.wallet, npc);
      }
    }

    const traders = Array.from(byWallet.values())
      .sort((a, b) => b.realizedPnlUsd - a.realizedPnlUsd)
      .slice(0, 50);

    const spotlight: TokenSpotlightResponse = {
      tokenAddress,
      symbol: resolvedSymbol,
      name: resolvedName,
      priceUsd,
      priceChange24hPct,
      volume24hUsd,
      traders,
      countsByFloor: countTradersByFloor(traders),
      combinedRealizedPnlUsd: traders.reduce((sum, trader) => sum + trader.realizedPnlUsd, 0),
      source: 'live-coingecko',
      cachedAt: now,
    };

    tokenCache.set(tokenAddress, {
      spotlight,
      expiresAt: now + CACHE_TTL_MS,
    });
    return spotlight;
  }

  function getStats(): CoinGeckoServiceStats {
    const now = nowFn();
    let activeProfiles = 0;
    for (const entry of profileCache.values()) {
      if (now < entry.expiresAt) {
        activeProfiles += 1;
      }
    }
    let activeDetails = 0;
    for (const entry of detailCache.values()) {
      if (now < entry.expiresAt) {
        activeDetails += 1;
      }
    }
    let activeTokens = 0;
    for (const entry of tokenCache.values()) {
      if (now < entry.expiresAt) {
        activeTokens += 1;
      }
    }
    const mode: 'live' | 'sample' =
      !apiKey || (seedState !== null && seedState.source === 'sample') ? 'sample' : 'live';

    return {
      mode,
      creditsSpent,
      maxCredits,
      cachedProfiles: activeProfiles,
      cachedDetails: activeDetails,
      cachedTokens: activeTokens,
      seededAt: seedState?.seededAt ?? 0,
    };
  }

  return {
    getFloorsSnapshot,
    refreshSeed,
    lookupWalletProfile,
    lookupWalletDetail,
    lookupTokenSpotlight,
    getStats,
  };
}
