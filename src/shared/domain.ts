declare const solanaAddressBrand: unique symbol;

export type SolanaAddress = string & { readonly [solanaAddressBrand]: 'SolanaAddress' };

export type FloorId = 1 | 2 | 3 | 4 | 5;

export type CritterSpecies =
  | 'bear'
  | 'hedgehog'
  | 'shiba'
  | 'bunny'
  | 'finch'
  | 'cat'
  | 'red-panda';

export type CritterMood =
  | 'idle'
  | 'happy'
  | 'alert'
  | 'celebrate'
  | 'worried'
  | 'determined'
  | 'sleepy';

export type TraderSource = 'live-coingecko' | 'sample';

export type TraderArchetype =
  | 'Auto Bot'
  | 'Sniper'
  | 'Whale'
  | 'Active Flipper'
  | 'Diamond Hands';

export type CameraViewMode = 'tower' | 'floor';

export interface FloorSpec {
  readonly id: FloorId;
  readonly code: string;
  readonly name: string;
  readonly tagline: string;
  readonly rangeLabel: string;
  readonly minRealizedPnlUsd: number | null;
  readonly maxRealizedPnlUsd: number | null;
  readonly accentHex: string;
  readonly softHex: string;
  readonly atmosphere: 'rain' | 'meadow' | 'trading' | 'skydeck' | 'penthouse';
}

export const FLOOR_IDS: readonly FloorId[] = [1, 2, 3, 4, 5] as const;

export const FLOORS: Readonly<Record<FloorId, FloorSpec>> = {
  1: {
    id: 1,
    code: 'F1',
    name: 'Basement',
    tagline: 'Paper hands, small wins, and warm tea',
    rangeLabel: 'Under $500',
    minRealizedPnlUsd: null,
    maxRealizedPnlUsd: 500,
    accentHex: '#6B7EA8',
    softHex: '#DCE3F0',
    atmosphere: 'rain',
  },
  2: {
    id: 2,
    code: 'F2',
    name: 'Lobby',
    tagline: 'Rising wallets building their first stack',
    rangeLabel: '$500 to $2.5K',
    minRealizedPnlUsd: 500,
    maxRealizedPnlUsd: 2_500,
    accentHex: '#47B58F',
    softHex: '#D8F1E7',
    atmosphere: 'meadow',
  },
  3: {
    id: 3,
    code: 'F3',
    name: 'Trading Floor',
    tagline: 'Active trench flippers riding daily volume',
    rangeLabel: '$2.5K to $15K',
    minRealizedPnlUsd: 2_500,
    maxRealizedPnlUsd: 15_000,
    accentHex: '#4C7CF0',
    softHex: '#DCE7FE',
    atmosphere: 'trading',
  },
  4: {
    id: 4,
    code: 'F4',
    name: 'Sky Deck',
    tagline: 'Consistent winners sizing into long-tail runs',
    rangeLabel: '$15K to $100K',
    minRealizedPnlUsd: 15_000,
    maxRealizedPnlUsd: 100_000,
    accentHex: '#E88677',
    softHex: '#FADFD9',
    atmosphere: 'skydeck',
  },
  5: {
    id: 5,
    code: 'F5',
    name: 'Penthouse',
    tagline: 'Top realized Solana traders above six figures',
    rangeLabel: '$100K+',
    minRealizedPnlUsd: 100_000,
    maxRealizedPnlUsd: null,
    accentHex: '#D49A2A',
    softHex: '#FBF0CF',
    atmosphere: 'penthouse',
  },
} as const;

export const CRITTER_SPECIES: readonly CritterSpecies[] = [
  'shiba',
  'bear',
  'cat',
  'bunny',
  'hedgehog',
  'finch',
  'red-panda',
] as const;

const CRITTER_ACCENTS: readonly string[] = [
  '#4C7CF0',
  '#47B58F',
  '#E88677',
  '#9A7CE8',
  '#EBC35B',
  '#5B9BD5',
  '#D97B93',
] as const;

const SOLANA_BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function parseSolanaAddress(raw: string): SolanaAddress | null {
  const trimmed = raw.trim();
  if (!SOLANA_BASE58_RE.test(trimmed)) {
    return null;
  }
  return trimmed as SolanaAddress;
}

export function parseFloorId(raw: unknown): FloorId | null {
  if (raw === 1 || raw === 2 || raw === 3 || raw === 4 || raw === 5) {
    return raw;
  }
  if (typeof raw === 'string') {
    const parsed = Number.parseInt(raw, 10);
    if (parsed === 1 || parsed === 2 || parsed === 3 || parsed === 4 || parsed === 5) {
      return parsed;
    }
  }
  return null;
}

export function floorForRealizedPnl(realizedPnlUsd: number): FloorId {
  if (!Number.isFinite(realizedPnlUsd) || realizedPnlUsd < 500) {
    return 1;
  }
  if (realizedPnlUsd < 2_500) {
    return 2;
  }
  if (realizedPnlUsd < 15_000) {
    return 3;
  }
  if (realizedPnlUsd < 100_000) {
    return 4;
  }
  return 5;
}

export function classifyTraderArchetype(args: {
  readonly realizedPnlUsd: number;
  readonly buys: number;
  readonly sells: number;
  readonly totalBuyUsd: number;
  readonly isAutomated: boolean;
  readonly roiPct: number | null;
}): TraderArchetype {
  if (args.isAutomated) {
    return 'Auto Bot';
  }
  const totalTrades = args.buys + args.sells;
  if (args.realizedPnlUsd >= 100_000 || args.totalBuyUsd >= 250_000) {
    return 'Whale';
  }
  if (totalTrades <= 12 && (args.roiPct ?? 0) >= 120) {
    return 'Sniper';
  }
  if (totalTrades >= 40) {
    return 'Active Flipper';
  }
  return 'Diamond Hands';
}

export function computeRoiPct(realizedPnlUsd: number, totalBuyUsd: number): number | null {
  if (!Number.isFinite(realizedPnlUsd) || !Number.isFinite(totalBuyUsd) || totalBuyUsd <= 0) {
    return null;
  }
  return (realizedPnlUsd / totalBuyUsd) * 100;
}

export function hashAddress(address: string): number {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < address.length; i += 1) {
    hash ^= address.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

export function shortAddress(address: string): string {
  if (address.length <= 10) {
    return address;
  }
  return `${address.slice(0, 4)}...${address.slice(-4)}`;
}

export function moodForPnl(realizedPnlUsd: number, floorId: FloorId): CritterMood {
  if (realizedPnlUsd < 0) {
    return 'worried';
  }
  if (floorId === 1) {
    return 'sleepy';
  }
  if (floorId === 5) {
    return 'celebrate';
  }
  if (floorId === 4) {
    return 'happy';
  }
  if (floorId === 3) {
    return 'determined';
  }
  return 'idle';
}

export function critterStyleForWallet(
  address: string,
  realizedPnlUsd: number,
  floorId: FloorId,
): {
  readonly species: CritterSpecies;
  readonly accentColor: string;
  readonly mood: CritterMood;
  readonly seed: number;
} {
  const seed = hashAddress(address);
  const species = CRITTER_SPECIES[seed % CRITTER_SPECIES.length] ?? 'shiba';
  const accentColor = CRITTER_ACCENTS[(seed >>> 4) % CRITTER_ACCENTS.length] ?? '#4C7CF0';
  const mood = moodForPnl(realizedPnlUsd, floorId);
  return { species, accentColor, mood, seed };
}

export function formatSignedUsd(value: number): string {
  if (!Number.isFinite(value)) {
    return '$0';
  }
  const sign = value < 0 ? '-' : value > 0 ? '+' : '';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  }
  if (abs >= 1_000) {
    return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  }
  if (abs >= 10) {
    return `${sign}$${abs.toFixed(0)}`;
  }
  return `${sign}$${abs.toFixed(2)}`;
}

export function formatUsd(value: number): string {
  if (!Number.isFinite(value)) {
    return '$0';
  }
  const abs = Math.abs(value);
  const prefix = value < 0 ? '-' : '';
  if (abs >= 1_000_000) {
    return `${prefix}$${(abs / 1_000_000).toFixed(2)}M`;
  }
  if (abs >= 1_000) {
    return `${prefix}$${(abs / 1_000).toFixed(1)}K`;
  }
  if (abs >= 10) {
    return `${prefix}$${abs.toFixed(0)}`;
  }
  return `${prefix}$${abs.toFixed(2)}`;
}

export function formatPriceUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value) || value <= 0) {
    return '-';
  }
  if (value >= 100) {
    return `$${value.toFixed(2)}`;
  }
  if (value >= 1) {
    return `$${value.toFixed(3)}`;
  }
  if (value >= 0.01) {
    return `$${value.toFixed(4)}`;
  }
  if (value >= 0.0001) {
    return `$${value.toFixed(6)}`;
  }
  return `$${value.toExponential(2)}`;
}

export function formatRoiPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return '-';
  }
  const sign = value > 0 ? '+' : '';
  if (Math.abs(value) >= 1_000) {
    return `${sign}${(value / 100).toFixed(1)}x`;
  }
  return `${sign}${value.toFixed(0)}%`;
}

export interface TokenHighlight {
  readonly address: string;
  readonly symbol: string;
  readonly name: string;
  readonly realizedPnlUsd: number;
  readonly unrealizedPnlUsd: number | null;
  readonly totalBuyUsd: number | null;
  readonly totalSellUsd: number | null;
  readonly avgBuyPriceUsd: number | null;
  readonly avgSellPriceUsd: number | null;
  readonly buys: number;
  readonly sells: number;
}

export interface WalletBalanceRow {
  readonly address: string;
  readonly symbol: string;
  readonly name: string;
  readonly balance: number;
  readonly valueUsd: number;
  readonly priceUsd: number;
  readonly h24ChangePct: number | null;
}

export interface WalletSwapRow {
  readonly txHash: string;
  readonly timestamp: string;
  readonly kind: 'buy' | 'sell';
  readonly poolDex: string;
  readonly volumeUsd: number;
  readonly fromTokenAddress: string;
  readonly toTokenAddress: string;
  readonly fromAmount: number;
  readonly toAmount: number;
}

export interface NpcTrader {
  readonly wallet: SolanaAddress;
  readonly displayName: string;
  readonly floorId: FloorId;
  readonly realizedPnlUsd: number;
  readonly unrealizedPnlUsd: number | null;
  readonly totalBuyUsd: number;
  readonly totalSellUsd: number;
  readonly avgBuyPriceUsd: number | null;
  readonly avgSellPriceUsd: number | null;
  readonly tokenBalance: number | null;
  readonly roiPct: number | null;
  readonly archetype: TraderArchetype;
  readonly buys: number;
  readonly sells: number;
  readonly isAutomated: boolean;
  readonly tokenSymbol: string;
  readonly tokenName: string;
  readonly tokenAddress: string;
  readonly quote: string;
  readonly species: CritterSpecies;
  readonly accentColor: string;
  readonly mood: CritterMood;
  readonly seed: number;
  readonly explorerUrl: string;
  readonly source: TraderSource;
  readonly isSample: boolean;
}

export interface WalletProfile {
  readonly wallet: SolanaAddress;
  readonly displayName: string;
  readonly earnedFloor: FloorId;
  readonly realizedPnlUsd: number;
  readonly unrealizedPnlUsd: number;
  readonly totalTokensTraded: number;
  readonly winRatePct: number | null;
  readonly totalBuys: number;
  readonly totalSells: number;
  readonly archetype: TraderArchetype;
  readonly topToken: TokenHighlight | null;
  readonly worstToken: TokenHighlight | null;
  readonly species: CritterSpecies;
  readonly accentColor: string;
  readonly mood: CritterMood;
  readonly seed: number;
  readonly explorerUrl: string;
  readonly cachedAt: number;
  readonly source: TraderSource;
  readonly isSample: boolean;
}

export interface WalletDetail {
  readonly profile: WalletProfile;
  readonly totalBalanceUsd: number;
  readonly totalHoldings: number;
  readonly balances: readonly WalletBalanceRow[];
  readonly tokenStats: readonly TokenHighlight[];
  readonly recentSwaps: readonly WalletSwapRow[];
  readonly cachedAt: number;
}

export interface TrendingPoolSummary {
  readonly tokenAddress: string;
  readonly symbol: string;
  readonly name: string;
  readonly priceChange24hPct: number;
  readonly volume24hUsd: number;
}

export interface FloorStats {
  readonly totalTraders: number;
  readonly liveTraders: number;
  readonly humanTraders: number;
  readonly botTraders: number;
  readonly combinedRealizedPnlUsd: number;
  readonly topTokenSymbol: string | null;
}

export interface FloorsResponse {
  readonly floors: readonly FloorSpec[];
  readonly npcsByFloor: Readonly<Record<FloorId, readonly NpcTrader[]>>;
  readonly floorStats: Readonly<Record<FloorId, FloorStats>>;
  readonly trendingPools: readonly TrendingPoolSummary[];
  readonly seededAt: number;
  readonly source: TraderSource;
  readonly presets: readonly {
    readonly label: string;
    readonly wallet: SolanaAddress;
    readonly floorHint: FloorId;
  }[];
}

export interface TokenSpotlightResponse {
  readonly tokenAddress: SolanaAddress;
  readonly symbol: string;
  readonly name: string;
  readonly priceUsd: number | null;
  readonly priceChange24hPct: number | null;
  readonly volume24hUsd: number | null;
  readonly traders: readonly NpcTrader[];
  readonly countsByFloor: Readonly<Record<FloorId, number>>;
  readonly combinedRealizedPnlUsd: number;
  readonly source: TraderSource;
  readonly cachedAt: number;
}

export interface LocalAvatar {
  readonly wallet: SolanaAddress;
  readonly handle: string;
  readonly earnedFloor: FloorId;
  readonly realizedPnlUsd: number;
  readonly topTokenSymbol: string | null;
  readonly species: CritterSpecies;
  readonly accentColor: string;
  readonly mood: CritterMood;
  readonly seed: number;
}

export const MAX_HANDLE_LENGTH = 20;

export function sanitizeText(raw: string, maxLength: number): string {
  const cleaned = raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, maxLength).trimEnd();
}
