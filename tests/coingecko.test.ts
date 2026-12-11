import { describe, expect, test } from 'bun:test';
import {
  FLOOR_IDS,
  floorForRealizedPnl,
  parseSolanaAddress,
  type SolanaAddress,
} from '../src/shared/domain.ts';
import {
  CACHE_TTL_MS,
  createCoinGeckoService,
  type FetchLike,
} from '../src/server/coingecko.ts';

function addr(raw: string): SolanaAddress {
  const parsed = parseSolanaAddress(raw);
  if (!parsed) {
    throw new Error(`Test fixture invalid Solana address: ${raw}`);
  }
  return parsed;
}

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeSyntheticSolanaAddress(index: number): SolanaAddress {
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const suffix =
    alphabet[Math.floor(index / (alphabet.length * alphabet.length)) % alphabet.length]! +
    alphabet[Math.floor(index / alphabet.length) % alphabet.length]! +
    alphabet[index % alphabet.length]!;
  return addr(`9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9Pu${suffix}`);
}

const WIF_MINT = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm';
const BONK_MINT = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const LEGACY_404_MINT = '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R';
const WSOL_MINT = 'So11111111111111111111111111111111111111112';
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

const WHALE_HUMAN = addr('u6PJ8DtQuPFnfmwHbGFULQ4u4EgjDiyYKjVEsynXq2w');
const WHALE_BOT = addr('28RWPC6XPxSxUVjd27KiNRtcHVxKtd6cjms7eBcxiqdV');
const SKYDECK_SNIPER = addr('9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin');
const TRADING_HUMAN = addr('HN7cABqLq46Es1jh92dQQisAq662SmxELLLsHHe4YWrH');
const LOBBY_WALLET = addr('vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg');
const BASEMENT_LOSS_WALLET = addr('4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU');
const BASEMENT_SMALL_WALLET = addr('7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs');
const ZERO_TRADE_WALLET = addr('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const SPOTLIGHT_MINT = addr('So11111111111111111111111111111111111111113');
const WIF_ADDR = addr(WIF_MINT);
const LEGACY_404_ADDR = addr(LEGACY_404_MINT);

function makeTrendingPayload() {
  return {
    data: [
      {
        id: 'solana_pool_wsol',
        type: 'pool',
        attributes: {
          name: 'SOL / USDC',
          price_change_percentage: { h24: '2.1' },
          volume_usd: { h24: '99000000' },
        },
        relationships: { base_token: { data: { id: `solana_${WSOL_MINT}` } } },
      },
      {
        id: 'solana_pool_usdc',
        type: 'pool',
        attributes: {
          name: 'USDC / USDT',
          price_change_percentage: { h24: '0.01' },
          volume_usd: { h24: '50000000' },
        },
        relationships: { base_token: { data: { id: `solana_${USDC_MINT}` } } },
      },
      {
        id: 'solana_pool_wif',
        type: 'pool',
        attributes: {
          name: 'WIF / SOL',
          price_change_percentage: { h24: '16.45' },
          volume_usd: { h24: '41250000.5' },
        },
        relationships: { base_token: { data: { id: `solana_${WIF_MINT}` } } },
      },
      {
        id: 'solana_pool_legacy',
        type: 'pool',
        attributes: {
          name: 'RAY / SOL',
          price_change_percentage: { h24: '-3.2' },
          volume_usd: { h24: '15000000' },
        },
        relationships: { base_token: { data: { id: `solana_${LEGACY_404_MINT}` } } },
      },
      {
        id: 'solana_pool_bonk',
        type: 'pool',
        attributes: {
          name: 'BONK / SOL',
          price_change_percentage: { h24: '8.75' },
          volume_usd: { h24: '33000000' },
        },
        relationships: { base_token: { data: { id: `solana_${BONK_MINT}` } } },
      },
    ],
    included: [
      {
        id: `solana_${WSOL_MINT}`,
        type: 'token',
        attributes: { address: WSOL_MINT, symbol: 'SOL', name: 'Wrapped SOL' },
      },
      {
        id: `solana_${USDC_MINT}`,
        type: 'token',
        attributes: { address: USDC_MINT, symbol: 'USDC', name: 'USD Coin' },
      },
      {
        id: `solana_${WIF_MINT}`,
        type: 'token',
        attributes: { address: WIF_MINT, symbol: 'WIF', name: 'dogwifhat' },
      },
      {
        id: `solana_${LEGACY_404_MINT}`,
        type: 'token',
        attributes: { address: LEGACY_404_MINT, symbol: 'RAY', name: 'Raydium' },
      },
      {
        id: `solana_${BONK_MINT}`,
        type: 'token',
        attributes: { address: BONK_MINT, symbol: 'BONK', name: 'Bonk' },
      },
    ],
  };
}

describe('CoinGecko service seed job', () => {
  test('filters out wSOL and stablecoins, skips 404 tokens, parses rich trader metrics, and computes floorStats', async () => {
    const requestedUrls: string[] = [];
    const seenHeaders: string[] = [];
    let now = 1_750_000_000_000;

    const mockFetch: FetchLike = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      const headers = new Headers(init?.headers);
      seenHeaders.push(headers.get('x-cg-pro-api-key') ?? '');

      if (url.includes('/trending_pools')) {
        return jsonResp(makeTrendingPayload());
      }
      if (url.includes(`/tokens/${LEGACY_404_MINT}/top_traders`)) {
        return jsonResp({ error: 'Token not indexed prior to Sep 2023' }, 404);
      }
      if (url.includes(`/tokens/${WIF_MINT}/top_traders`)) {
        return jsonResp({
          data: {
            id: `solana_${WIF_MINT}`,
            type: 'top_trader',
            attributes: {
              traders: [
                {
                  rank: 1,
                  address: WHALE_BOT,
                  label: 'Wallet 1',
                  realized_pnl_usd: '925000.42',
                  unrealized_pnl_usd: null,
                  total_buy_usd: '4100000.00',
                  total_sell_usd: '5025000.42',
                  average_buy_price_usd: '1.25',
                  average_sell_price_usd: '1.53',
                  token_balance: '0',
                  total_buy_count: 850,
                  total_sell_count: 420,
                  explorer_url: `https://solscan.io/account/${WHALE_BOT}`,
                },
                {
                  rank: 2,
                  address: WHALE_HUMAN,
                  label: null,
                  realized_pnl_usd: '285400.12',
                  unrealized_pnl_usd: '19200.50',
                  total_buy_usd: '190000.00',
                  total_sell_usd: '475400.12',
                  average_buy_price_usd: '0.84',
                  average_sell_price_usd: '2.10',
                  token_balance: '9142.5',
                  total_buy_count: 14,
                  total_sell_count: 9,
                  explorer_url: `https://solscan.io/account/${WHALE_HUMAN}`,
                },
                {
                  rank: 3,
                  address: SKYDECK_SNIPER,
                  label: 'SkyPilot',
                  realized_pnl_usd: '42500.00',
                  unrealized_pnl_usd: null,
                  total_buy_usd: '10000.00',
                  total_sell_usd: '52500.00',
                  average_buy_price_usd: '0.42',
                  average_sell_price_usd: '2.205',
                  token_balance: null,
                  total_buy_count: 4,
                  total_sell_count: 5,
                  explorer_url: `https://solscan.io/account/${SKYDECK_SNIPER}`,
                },
              ],
            },
          },
        });
      }
      if (url.includes(`/tokens/${BONK_MINT}/top_traders`)) {
        return jsonResp({
          data: {
            id: `solana_${BONK_MINT}`,
            type: 'top_trader',
            attributes: {
              traders: [
                {
                  rank: 1,
                  address: TRADING_HUMAN,
                  label: null,
                  realized_pnl_usd: '6450.85',
                  unrealized_pnl_usd: '-120.5',
                  total_buy_usd: '12901.70',
                  total_sell_usd: '19352.55',
                  average_buy_price_usd: '0.000021',
                  average_sell_price_usd: '0.0000315',
                  token_balance: '1500000',
                  total_buy_count: 25,
                  total_sell_count: 20,
                },
                {
                  rank: 2,
                  address: LOBBY_WALLET,
                  label: null,
                  realized_pnl_usd: '1240.00',
                  unrealized_pnl_usd: '110.00',
                  total_buy_usd: '2480.00',
                  total_sell_usd: '3720.00',
                  average_buy_price_usd: '0.00002',
                  average_sell_price_usd: '0.00003',
                  token_balance: '400000',
                  total_buy_count: 8,
                  total_sell_count: 7,
                },
                {
                  rank: 3,
                  address: BASEMENT_SMALL_WALLET,
                  label: null,
                  realized_pnl_usd: '280.50',
                  unrealized_pnl_usd: '12.00',
                  total_buy_usd: '900.00',
                  total_sell_usd: '1180.50',
                  average_buy_price_usd: '0.000025',
                  average_sell_price_usd: '0.000033',
                  token_balance: '10000',
                  total_buy_count: 4,
                  total_sell_count: 3,
                },
                {
                  rank: 4,
                  address: BASEMENT_LOSS_WALLET,
                  label: null,
                  realized_pnl_usd: '-640.00',
                  unrealized_pnl_usd: '-40.00',
                  total_buy_usd: '2000.00',
                  total_sell_usd: '1360.00',
                  average_buy_price_usd: '0.00004',
                  average_sell_price_usd: '0.000027',
                  token_balance: '0',
                  total_buy_count: 6,
                  total_sell_count: 6,
                },
              ],
            },
          },
        });
      }
      return jsonResp({ error: 'unexpected url' }, 500);
    };

    const service = createCoinGeckoService({
      apiKey: 'cg-test-key',
      fetchFn: mockFetch,
      nowFn: () => now,
    });

    const snapshot = await service.getFloorsSnapshot();

    expect(seenHeaders.every((key) => key === 'cg-test-key')).toBe(true);
    expect(requestedUrls.length).toBe(5);
    expect(requestedUrls.some((url) => url.includes(WSOL_MINT))).toBe(false);
    expect(requestedUrls.some((url) => url.includes(USDC_MINT))).toBe(false);
    expect(requestedUrls.some((url) => url.includes('/wallets/'))).toBe(false);

    expect(snapshot.source).toBe('live-coingecko');
    expect('onlineCounts' in snapshot).toBe(false);
    expect(snapshot.trendingPools.map((p) => p.symbol)).toEqual(['WIF', 'RAY', 'BONK']);

    const floor5 = snapshot.npcsByFloor[5];
    expect(floor5[0]?.wallet).toBe(WHALE_HUMAN);
    expect(floor5[0]?.isAutomated).toBe(false);
    expect(floor5[0]?.totalBuyUsd).toBe(190_000);
    expect(floor5[0]?.totalSellUsd).toBe(475_400.12);
    expect(floor5[0]?.avgBuyPriceUsd).toBe(0.84);
    expect(floor5[0]?.avgSellPriceUsd).toBe(2.1);
    expect(floor5[0]?.tokenBalance).toBe(9142.5);
    expect(floor5[0]?.roiPct).toBeCloseTo((285_400.12 / 190_000) * 100, 5);
    expect(floor5[0]?.archetype).toBe('Whale');

    expect(floor5[1]?.wallet).toBe(WHALE_BOT);
    expect(floor5[1]?.isAutomated).toBe(true);
    expect(floor5[1]?.unrealizedPnlUsd).toBeNull();
    expect(floor5[1]?.archetype).toBe('Auto Bot');

    const floor4First = snapshot.npcsByFloor[4][0];
    expect(floor4First?.wallet).toBe(SKYDECK_SNIPER);
    expect(floor4First?.roiPct).toBe(425);
    expect(floor4First?.archetype).toBe('Sniper');
    expect(floor4First?.avgBuyPriceUsd).toBe(0.42);
    expect(floor4First?.avgSellPriceUsd).toBe(2.205);

    const floor3First = snapshot.npcsByFloor[3][0];
    expect(floor3First?.wallet).toBe(TRADING_HUMAN);
    expect(floor3First?.roiPct).toBeCloseTo(50, 5);
    expect(floor3First?.archetype).toBe('Active Flipper');

    const floor2First = snapshot.npcsByFloor[2][0];
    expect(floor2First?.wallet).toBe(LOBBY_WALLET);
    expect(floor2First?.source).toBe('live-coingecko');

    const floor1 = snapshot.npcsByFloor[1];
    expect(floor1[0]?.wallet).toBe(BASEMENT_LOSS_WALLET);
    expect(floor1[0]?.source).toBe('live-coingecko');
    expect(floor1[1]?.wallet).toBe(BASEMENT_SMALL_WALLET);
    expect(floor1[1]?.source).toBe('live-coingecko');

    for (const floorId of FLOOR_IDS) {
      expect(snapshot.npcsByFloor[floorId].length).toBe(5);
      for (const npc of snapshot.npcsByFloor[floorId]) {
        expect(parseSolanaAddress(npc.wallet)).not.toBeNull();
        expect(floorForRealizedPnl(npc.realizedPnlUsd)).toBe(floorId);
      }
    }

    expect(snapshot.floorStats[5].totalTraders).toBe(5);
    expect(snapshot.floorStats[5].liveTraders).toBe(2);
    expect(snapshot.floorStats[5].humanTraders).toBe(4);
    expect(snapshot.floorStats[5].botTraders).toBe(1);
    expect(snapshot.floorStats[5].topTokenSymbol).toBe('WIF');
    expect(snapshot.floorStats[5].combinedRealizedPnlUsd).toBeCloseTo(
      snapshot.npcsByFloor[5].reduce((sum, npc) => sum + npc.realizedPnlUsd, 0),
      5,
    );

    expect(snapshot.floorStats[1].totalTraders).toBe(5);
    expect(snapshot.floorStats[1].liveTraders).toBe(2);
    expect(snapshot.floorStats[1].topTokenSymbol).toBe('BONK');

    const f5Preset = snapshot.presets.find((p) => p.floorHint === 5);
    const f4Preset = snapshot.presets.find((p) => p.floorHint === 4);
    const f3Preset = snapshot.presets.find((p) => p.floorHint === 3);
    const f1Preset = snapshot.presets.find((p) => p.floorHint === 1);
    expect(f5Preset?.wallet).toBe(WHALE_HUMAN);
    expect(f4Preset?.wallet).toBe(SKYDECK_SNIPER);
    expect(f3Preset?.wallet).toBe(TRADING_HUMAN);
    expect(f1Preset?.wallet).toBe(BASEMENT_LOSS_WALLET);

    now += 59 * 60 * 1000;
    await service.getFloorsSnapshot();
    expect(requestedUrls.length).toBe(5);

    now += 2 * 60 * 1000;
    await service.getFloorsSnapshot();
    expect(requestedUrls.length).toBe(10);
  });

  test('queries up to 34 trending tokens across 2 pages and retains up to 100 live deduplicated traders per floor', async () => {
    const requestedUrls: string[] = [];
    const page1Mints = Array.from({ length: 20 }, (_, i) => makeSyntheticSolanaAddress(i + 1));
    const page2Mints = Array.from({ length: 20 }, (_, i) => makeSyntheticSolanaAddress(i + 21));

    const makeTrendingPayload = (mints: readonly string[], offset: number) => ({
      data: mints.map((mint, i) => ({
        id: `solana_pool_${offset + i}`,
        type: 'pool',
        attributes: {
          name: `TOK${offset + i} / SOL`,
          price_change_percentage: { h24: String(5 + i) },
          volume_usd: { h24: String(1_000_000 * (i + 1)) },
        },
        relationships: { base_token: { data: { id: `solana_${mint}` } } },
      })),
      included: mints.map((mint, i) => ({
        id: `solana_${mint}`,
        type: 'token',
        attributes: { address: mint, symbol: `TOK${offset + i}`, name: `Token ${offset + i}` },
      })),
    });

    const floor3Wallets = Array.from({ length: 110 }, (_, i) => makeSyntheticSolanaAddress(200 + i));

    const mockFetch: FetchLike = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);

      if (url.includes('/trending_pools?page=1')) {
        return jsonResp(makeTrendingPayload(page1Mints, 0));
      }
      if (url.includes('/trending_pools?page=2')) {
        return jsonResp(makeTrendingPayload(page2Mints, 20));
      }

      if (url.includes(`/tokens/${page1Mints[0]}/top_traders`)) {
        return jsonResp({
          data: {
            attributes: {
              traders: floor3Wallets.slice(0, 60).map((wallet, idx) => ({
                address: wallet,
                label: null,
                realized_pnl_usd: String(9_800 - idx * 50),
                unrealized_pnl_usd: '150',
                total_buy_usd: '5000',
                total_sell_usd: String(14_800 - idx * 50),
                average_buy_price_usd: '0.10',
                average_sell_price_usd: '0.25',
                token_balance: '1000',
                total_buy_count: idx < 3 ? 900 : 12,
                total_sell_count: idx < 3 ? 400 : 10,
              })),
            },
          },
        });
      }

      if (url.includes(`/tokens/${page1Mints[1]}/top_traders`)) {
        return jsonResp({
          data: {
            attributes: {
              traders: floor3Wallets.slice(60).map((wallet, idx) => ({
                address: wallet,
                label: null,
                realized_pnl_usd: String(6_000 - idx * 50),
                unrealized_pnl_usd: '100',
                total_buy_usd: '3000',
                total_sell_usd: String(9_000 - idx * 50),
                average_buy_price_usd: '0.10',
                average_sell_price_usd: '0.20',
                token_balance: '500',
                total_buy_count: 10,
                total_sell_count: 8,
              })),
            },
          },
        });
      }

      return jsonResp({ data: { attributes: { traders: [] } } });
    };

    const service = createCoinGeckoService({
      apiKey: 'cg-test-key',
      fetchFn: mockFetch,
    });

    const snapshot = await service.getFloorsSnapshot();

    expect(snapshot.trendingPools.length).toBe(34);
    expect(requestedUrls.length).toBe(36);

    const floor3 = snapshot.npcsByFloor[3];
    expect(floor3.length).toBe(100);
    expect(floor3.every((npc) => !npc.isSample)).toBe(true);
    expect(floor3.every((npc) => !npc.isAutomated)).toBe(true);
    expect(floor3[0]?.realizedPnlUsd).toBe(9_650);

    expect(snapshot.floorStats[3]).toEqual({
      totalTraders: 100,
      liveTraders: 100,
      humanTraders: 100,
      botTraders: 0,
      combinedRealizedPnlUsd: floor3.reduce((sum, npc) => sum + npc.realizedPnlUsd, 0),
      topTokenSymbol: 'TOK0',
    });
  });
});

describe('CoinGecko per-wallet profile, detail, cache, and credit safety', () => {
  test('parses wallet PnL token_stats metrics, winRatePct, archetype, balances, and trades', async () => {
    const requestedUrls: string[] = [];
    let now = 1_750_000_000_000;

    const mockFetch: FetchLike = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);

      if (url.includes(`/wallets/${WHALE_HUMAN}/pnl`)) {
        return jsonResp({
          data: {
            id: WHALE_HUMAN,
            type: 'wallet_pnl',
            attributes: {
              wallet_address: WHALE_HUMAN,
              total_realized_pnl_usd: '142500.75',
              total_unrealized_pnl_usd: null,
              total_tokens: 3,
              token_stats: [
                {
                  network: 'solana',
                  address: BONK_MINT,
                  name: 'Bonk',
                  symbol: 'BONK',
                  realized_pnl_usd: '-3200.50',
                  unrealized_pnl_usd: null,
                  total_buy_usd: '12000.00',
                  total_sell_usd: '8799.50',
                  average_buy_price_usd: '0.000032',
                  average_sell_price_usd: '0.000023',
                  total_buy_count: 5,
                  total_sell_count: 5,
                },
                {
                  network: 'solana',
                  address: WIF_MINT,
                  name: 'dogwifhat',
                  symbol: 'WIF',
                  realized_pnl_usd: '150701.25',
                  unrealized_pnl_usd: '12000.00',
                  total_buy_usd: '80000.00',
                  total_sell_usd: '230701.25',
                  average_buy_price_usd: '0.62',
                  average_sell_price_usd: '1.78',
                  total_buy_count: 10,
                  total_sell_count: 8,
                },
                {
                  network: 'solana',
                  address: LEGACY_404_MINT,
                  name: 'Raydium',
                  symbol: 'RAY',
                  realized_pnl_usd: '-5000.00',
                  unrealized_pnl_usd: '-250.00',
                  total_buy_usd: '15000.00',
                  total_sell_usd: '10000.00',
                  average_buy_price_usd: '4.50',
                  average_sell_price_usd: '3.00',
                  total_buy_count: 2,
                  total_sell_count: 2,
                },
              ],
            },
          },
        });
      }

      if (url.includes(`/wallets/${WHALE_BOT}/pnl`)) {
        return jsonResp({
          data: {
            id: WHALE_BOT,
            type: 'wallet_pnl',
            attributes: {
              wallet_address: WHALE_BOT,
              total_realized_pnl_usd: '18500.00',
              total_unrealized_pnl_usd: '0',
              total_tokens: 2,
              token_stats: [
                {
                  network: 'solana',
                  address: WIF_MINT,
                  name: 'dogwifhat',
                  symbol: 'WIF',
                  realized_pnl_usd: '12500.00',
                  total_buy_usd: '100000.00',
                  total_sell_usd: '112500.00',
                  total_buy_count: 700,
                  total_sell_count: 650,
                },
                {
                  network: 'solana',
                  address: BONK_MINT,
                  name: 'Bonk',
                  symbol: 'BONK',
                  realized_pnl_usd: '6000.00',
                  total_buy_usd: '40000.00',
                  total_sell_usd: '46000.00',
                  total_buy_count: 700,
                  total_sell_count: 600,
                },
              ],
            },
          },
        });
      }

      if (url.includes(`/wallets/${WHALE_HUMAN}/balances`)) {
        return jsonResp({
          data: {
            id: WHALE_HUMAN,
            type: 'wallet_balances',
            attributes: {
              total_value_usd: '52400.50',
              total_holdings: 2,
              balances: [
                {
                  network: 'solana',
                  address: WIF_MINT,
                  name: 'dogwifhat',
                  symbol: 'WIF',
                  balance: '20000',
                  price_usd: '1.50',
                  value_usd: '30000.00',
                  h24_price_change_percentage: '12.4',
                },
                {
                  network: 'solana',
                  address: WSOL_MINT,
                  name: 'Wrapped SOL',
                  symbol: 'SOL',
                  balance: '140',
                  price_usd: '160.00',
                  value_usd: '22400.50',
                  h24_price_change_percentage: null,
                },
              ],
            },
          },
        });
      }

      if (url.includes(`/wallets/${WHALE_HUMAN}/trades`)) {
        return jsonResp({
          data: [
            {
              id: 'sol_trade_1',
              type: 'trade',
              attributes: {
                tx_hash: '5xTxHashExample1',
                block_timestamp: '2026-06-05T10:15:00Z',
                kind: 'sell',
                pool_dex: 'raydium',
                volume_in_usd: '18500.25',
                from_token_address: WIF_MINT,
                to_token_address: WSOL_MINT,
                from_token_amount: '12333.5',
                to_token_amount: '115.6',
              },
            },
          ],
        });
      }

      if (url.includes(`/wallets/${ZERO_TRADE_WALLET}/pnl`)) {
        return jsonResp({
          data: {
            id: ZERO_TRADE_WALLET,
            type: 'wallet_pnl',
            attributes: {
              total_realized_pnl_usd: '0',
              total_unrealized_pnl_usd: null,
              total_tokens: 0,
              token_stats: [],
            },
          },
        });
      }

      if (url.includes(`/wallets/${ZERO_TRADE_WALLET}/balances`)) {
        return jsonResp({ error: 'Not found' }, 404);
      }

      if (url.includes(`/wallets/${ZERO_TRADE_WALLET}/trades`)) {
        return jsonResp({ data: [] });
      }

      return jsonResp({ error: 'not found' }, 404);
    };

    const service = createCoinGeckoService({
      apiKey: 'cg-test-key',
      fetchFn: mockFetch,
      nowFn: () => now,
    });

    const profile = await service.lookupWalletProfile(WHALE_HUMAN);
    expect(profile.earnedFloor).toBe(5);
    expect(profile.realizedPnlUsd).toBe(142_500.75);
    expect(profile.unrealizedPnlUsd).toBe(0);
    expect(profile.totalBuys).toBe(17);
    expect(profile.totalSells).toBe(15);
    expect(profile.winRatePct).toBeCloseTo(100 / 3, 5);
    expect(profile.archetype).toBe('Whale');
    expect(profile.topToken?.symbol).toBe('WIF');
    expect(profile.topToken?.unrealizedPnlUsd).toBe(12_000);
    expect(profile.topToken?.totalBuyUsd).toBe(80_000);
    expect(profile.topToken?.totalSellUsd).toBe(230_701.25);
    expect(profile.topToken?.avgBuyPriceUsd).toBe(0.62);
    expect(profile.topToken?.avgSellPriceUsd).toBe(1.78);
    expect(profile.worstToken?.symbol).toBe('RAY');
    expect(profile.worstToken?.unrealizedPnlUsd).toBe(-250);
    expect(profile.source).toBe('live-coingecko');
    expect(requestedUrls.length).toBe(1);

    const botProfile = await service.lookupWalletProfile(WHALE_BOT);
    expect(botProfile.totalBuys).toBe(1400);
    expect(botProfile.totalSells).toBe(1250);
    expect(botProfile.winRatePct).toBe(100);
    expect(botProfile.archetype).toBe('Auto Bot');

    const detail = await service.lookupWalletDetail(WHALE_HUMAN);
    expect(requestedUrls.length).toBe(4);
    expect(detail.totalBalanceUsd).toBe(52_400.5);
    expect(detail.balances[0]?.symbol).toBe('WIF');
    expect(detail.balances[1]?.h24ChangePct).toBeNull();
    expect(detail.recentSwaps.length).toBe(1);
    expect(detail.recentSwaps[0]?.poolDex).toBe('raydium');
    expect(detail.tokenStats.length).toBe(3);

    now += 30 * 60 * 1000;
    await service.lookupWalletProfile(WHALE_HUMAN);
    await service.lookupWalletDetail(WHALE_HUMAN);
    expect(requestedUrls.length).toBe(4);

    const zeroProfile = await service.lookupWalletProfile(ZERO_TRADE_WALLET);
    expect(zeroProfile.realizedPnlUsd).toBe(0);
    expect(zeroProfile.earnedFloor).toBe(1);
    expect(zeroProfile.totalBuys).toBe(0);
    expect(zeroProfile.totalSells).toBe(0);
    expect(zeroProfile.winRatePct).toBeNull();
    expect(zeroProfile.archetype).toBe('Diamond Hands');
    expect(zeroProfile.topToken).toBeNull();
    expect(zeroProfile.worstToken).toBeNull();

    const zeroDetail = await service.lookupWalletDetail(ZERO_TRADE_WALLET);
    expect(zeroDetail.balances).toEqual([]);
    expect(zeroDetail.recentSwaps).toEqual([]);

    now += CACHE_TTL_MS + 1;
    await service.lookupWalletProfile(WHALE_HUMAN);
    expect(requestedUrls.filter((u) => u.includes(`/wallets/${WHALE_HUMAN}/pnl`)).length).toBe(2);
  });

  test('blocks outbound calls cleanly once creditsSpent reaches maxCredits', async () => {
    let fetchCalls = 0;
    const mockFetch: FetchLike = async () => {
      fetchCalls += 1;
      return jsonResp({
        data: {
          attributes: {
            total_realized_pnl_usd: '2500',
            total_unrealized_pnl_usd: '0',
            total_tokens: 1,
            token_stats: [],
          },
        },
      });
    };

    const service = createCoinGeckoService({
      apiKey: 'cg-test-key',
      maxCredits: 1,
      fetchFn: mockFetch,
    });

    const first = await service.lookupWalletProfile(TRADING_HUMAN);
    expect(first.source).toBe('live-coingecko');
    expect(first.earnedFloor).toBe(3);
    expect(fetchCalls).toBe(1);
    expect(service.getStats().creditsSpent).toBe(1);

    const second = await service.lookupWalletProfile(LOBBY_WALLET);
    expect(fetchCalls).toBe(1);
    expect(service.getStats().creditsSpent).toBe(1);
    expect(second.source).toBe('sample');
    expect(second.wallet).toBe(LOBBY_WALLET);

    const firstAgain = await service.lookupWalletProfile(TRADING_HUMAN);
    expect(firstAgain.source).toBe('live-coingecko');
    expect(fetchCalls).toBe(1);
  });

  test('serves full sample rosters and profiles with zero network calls when API key is absent', async () => {
    let fetchCalls = 0;
    const mockFetch: FetchLike = async () => {
      fetchCalls += 1;
      throw new Error('Should not be called without API key');
    };

    const service = createCoinGeckoService({
      apiKey: '',
      fetchFn: mockFetch,
    });

    const snapshot = await service.getFloorsSnapshot();
    expect(fetchCalls).toBe(0);
    expect(snapshot.source).toBe('sample');
    expect(service.getStats().mode).toBe('sample');

    for (const floorId of FLOOR_IDS) {
      expect(snapshot.npcsByFloor[floorId].length).toBe(5);
      expect(snapshot.floorStats[floorId].totalTraders).toBe(5);
      expect(snapshot.floorStats[floorId].liveTraders).toBe(0);
      expect(snapshot.floorStats[floorId].topTokenSymbol).not.toBeNull();
      for (const npc of snapshot.npcsByFloor[floorId]) {
        expect(npc.source).toBe('sample');
        expect(npc.isSample).toBe(true);
        expect(parseSolanaAddress(npc.wallet)).not.toBeNull();
        expect(floorForRealizedPnl(npc.realizedPnlUsd)).toBe(floorId);
      }
    }

    const profile = await service.lookupWalletProfile(WHALE_HUMAN);
    const detail = await service.lookupWalletDetail(WHALE_HUMAN);
    expect(fetchCalls).toBe(0);
    expect(profile.source).toBe('sample');
    expect(profile.isSample).toBe(true);
    expect(profile.winRatePct).toBe(50);
    expect(detail.profile.wallet).toBe(WHALE_HUMAN);
    expect(detail.balances).toEqual([]);
    expect(detail.recentSwaps).toEqual([]);
  });
});

describe('CoinGecko Token Spotlight', () => {
  test('parses 50 live traders, fetches token metadata in parallel when unseeded, reuses trendingPools metadata, and caches for 60 minutes', async () => {
    const requestedUrls: string[] = [];
    let now = 1_750_000_000_000;

    const pnls = [
      ...Array.from({ length: 10 }, (_, i) => 250_000 - i * 10_000),
      ...Array.from({ length: 10 }, (_, i) => 60_000 - i * 4_000),
      ...Array.from({ length: 10 }, (_, i) => 12_000 - i * 800),
      ...Array.from({ length: 10 }, (_, i) => 2_200 - i * 150),
      ...Array.from({ length: 10 }, (_, i) => 400 - i * 120),
    ];
    const tradersPayload = pnls.map((pnl, i) => ({
      rank: i + 1,
      address: makeSyntheticSolanaAddress(500 + i),
      label: i === 0 ? 'TopCat' : null,
      realized_pnl_usd: String(pnl),
      unrealized_pnl_usd: i % 2 === 0 ? '500.25' : null,
      total_buy_usd: '10000',
      total_sell_usd: String(Math.max(0, 10_000 + pnl)),
      average_buy_price_usd: '0.12',
      average_sell_price_usd: '0.24',
      token_balance: '1250.5',
      total_buy_count: i === 1 ? 700 : 4,
      total_sell_count: i === 1 ? 500 : 3,
    }));

    const mockFetch: FetchLike = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);

      if (url.includes('/trending_pools')) {
        return jsonResp(makeTrendingPayload());
      }
      if (url.includes(`/tokens/${SPOTLIGHT_MINT}/top_traders`)) {
        return jsonResp({ data: { attributes: { traders: tradersPayload } } });
      }
      if (url.endsWith(`/tokens/${SPOTLIGHT_MINT}`)) {
        return jsonResp({
          data: {
            attributes: {
              address: SPOTLIGHT_MINT,
              symbol: 'MEOW',
              name: 'Meow Coin',
              price_usd: '0.425',
              volume_usd: { h24: '18500000.5' },
            },
          },
        });
      }
      if (url.includes(`/tokens/${WIF_MINT}/top_traders`)) {
        return jsonResp({ data: { attributes: { traders: tradersPayload.slice(0, 5) } } });
      }
      return jsonResp({ error: 'not found' }, 404);
    };

    const service = createCoinGeckoService({
      apiKey: 'cg-test-key',
      fetchFn: mockFetch,
      nowFn: () => now,
    });

    const spotlight = await service.lookupTokenSpotlight(SPOTLIGHT_MINT);
    expect(requestedUrls.length).toBe(2);
    expect(requestedUrls.some((u) => u.includes(`/tokens/${SPOTLIGHT_MINT}/top_traders?traders=50&sort=realized_pnl_usd_desc`))).toBe(true);
    expect(requestedUrls.some((u) => u.endsWith(`/tokens/${SPOTLIGHT_MINT}`))).toBe(true);

    expect(spotlight.source).toBe('live-coingecko');
    expect(spotlight.tokenAddress).toBe(SPOTLIGHT_MINT);
    expect(spotlight.symbol).toBe('MEOW');
    expect(spotlight.name).toBe('Meow Coin');
    expect(spotlight.priceUsd).toBe(0.425);
    expect(spotlight.volume24hUsd).toBe(18_500_000.5);
    expect(spotlight.traders.length).toBe(50);
    expect(spotlight.traders.every((t) => !t.isSample && t.source === 'live-coingecko')).toBe(true);
    expect(spotlight.traders[0]?.displayName).toBe('TopCat');
    expect(spotlight.traders[0]?.avgBuyPriceUsd).toBe(0.12);
    expect(spotlight.traders[0]?.avgSellPriceUsd).toBe(0.24);
    expect(spotlight.traders[0]?.tokenBalance).toBe(1250.5);
    expect(spotlight.traders[0]?.roiPct).toBeCloseTo(2500, 5);
    expect(spotlight.traders[0]?.archetype).toBe('Whale');
    expect(spotlight.traders[1]?.archetype).toBe('Auto Bot');
    expect(spotlight.countsByFloor).toEqual({ 1: 10, 2: 10, 3: 10, 4: 10, 5: 10 });
    expect(spotlight.combinedRealizedPnlUsd).toBeCloseTo(
      pnls.reduce((sum, v) => sum + v, 0),
      5,
    );
    expect(service.getStats().cachedTokens).toBe(1);

    now += 30 * 60 * 1000;
    const cached = await service.lookupTokenSpotlight(SPOTLIGHT_MINT);
    expect(cached).toEqual(spotlight);
    expect(requestedUrls.length).toBe(2);

    now += CACHE_TTL_MS + 1;
    await service.lookupTokenSpotlight(SPOTLIGHT_MINT);
    expect(requestedUrls.length).toBe(4);

    await service.getFloorsSnapshot();
    const callsBeforeWif = requestedUrls.length;
    const wifSpotlight = await service.lookupTokenSpotlight(WIF_ADDR);
    expect(requestedUrls.length).toBe(callsBeforeWif + 1);
    expect(wifSpotlight.symbol).toBe('WIF');
    expect(wifSpotlight.name).toBe('dogwifhat');
    expect(wifSpotlight.priceChange24hPct).toBe(16.45);
    expect(wifSpotlight.volume24hUsd).toBe(41_250_000.5);
    expect(wifSpotlight.traders.length).toBe(5);
  });

  test('returns empty live traders array on 404 token without throwing and caches result', async () => {
    let calls = 0;
    let now = 1_750_000_000_000;

    const mockFetch: FetchLike = async (input) => {
      calls += 1;
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/top_traders')) {
        return jsonResp({ error: 'Token predates Sep 2023' }, 404);
      }
      return jsonResp({
        data: {
          attributes: {
            address: LEGACY_404_MINT,
            symbol: 'RAY',
            name: 'Raydium',
            price_usd: '2.15',
            volume_usd: { h24: '9500000' },
          },
        },
      });
    };

    const service = createCoinGeckoService({
      apiKey: 'cg-test-key',
      fetchFn: mockFetch,
      nowFn: () => now,
    });

    const spotlight = await service.lookupTokenSpotlight(LEGACY_404_ADDR);
    expect(spotlight.source).toBe('live-coingecko');
    expect(spotlight.symbol).toBe('RAY');
    expect(spotlight.name).toBe('Raydium');
    expect(spotlight.priceUsd).toBe(2.15);
    expect(spotlight.traders).toEqual([]);
    expect(spotlight.countsByFloor).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 });
    expect(spotlight.combinedRealizedPnlUsd).toBe(0);
    expect(calls).toBe(2);

    now += 10 * 60 * 1000;
    await service.lookupTokenSpotlight(LEGACY_404_ADDR);
    expect(calls).toBe(2);
  });

  test('serves sample token spotlight with zero network calls when API key is absent', async () => {
    let calls = 0;
    const mockFetch: FetchLike = async () => {
      calls += 1;
      throw new Error('Should not be called without API key');
    };

    const service = createCoinGeckoService({
      apiKey: '',
      fetchFn: mockFetch,
    });

    const wifSample = await service.lookupTokenSpotlight(WIF_ADDR);
    expect(calls).toBe(0);
    expect(wifSample.source).toBe('sample');
    expect(wifSample.symbol).toBe('WIF');
    expect(wifSample.traders.length).toBeGreaterThan(0);
    expect(wifSample.traders.every((t) => t.isSample && t.tokenAddress === WIF_MINT)).toBe(true);

    const customSample = await service.lookupTokenSpotlight(SPOTLIGHT_MINT);
    expect(calls).toBe(0);
    expect(customSample.source).toBe('sample');
    expect(customSample.tokenAddress).toBe(SPOTLIGHT_MINT);
    expect(customSample.traders.length).toBeGreaterThan(0);
    expect(customSample.traders.every((t) => t.tokenAddress === SPOTLIGHT_MINT)).toBe(true);
    expect(service.getStats().cachedTokens).toBe(2);
  });

  test('filters zero-buy transfer sells from top_traders and adjusts wallet PnL for both complete and truncated token_stats', async () => {
    const completeWallet = makeSyntheticSolanaAddress(901);
    const truncatedWallet = makeSyntheticSolanaAddress(902);
    const zeroBuyDumper = makeSyntheticSolanaAddress(903);
    const realBuyer = makeSyntheticSolanaAddress(904);

    const mockFetch: FetchLike = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes(`/tokens/${WIF_MINT}/top_traders`)) {
        return jsonResp({
          data: {
            attributes: {
              traders: [
                {
                  address: zeroBuyDumper,
                  realized_pnl_usd: '5860000',
                  total_buy_usd: '0',
                  total_sell_usd: '5860000',
                  total_buy_count: 0,
                  total_sell_count: 12,
                },
                {
                  address: realBuyer,
                  realized_pnl_usd: '22000',
                  total_buy_usd: '10000',
                  total_sell_usd: '32000',
                  total_buy_count: 4,
                  total_sell_count: 6,
                },
              ],
            },
          },
        });
      }
      if (url.includes(`/tokens/${WIF_MINT}`)) {
        return jsonResp({
          data: { attributes: { address: WIF_MINT, symbol: 'WIF', name: 'dogwifhat', price_usd: '1.2' } },
        });
      }
      if (url.includes(`/wallets/${completeWallet}/pnl`)) {
        return jsonResp({
          data: {
            attributes: {
              wallet_address: completeWallet,
              total_realized_pnl_usd: '3900',
              total_unrealized_pnl_usd: '0',
              total_tokens: 2,
              token_stats: [
                {
                  network: 'solana',
                  address: USDC_MINT,
                  symbol: 'USD1',
                  name: 'USD1',
                  realized_pnl_usd: '3700',
                  total_buy_count: 0,
                  total_sell_count: 5,
                },
                {
                  network: 'solana',
                  address: WIF_MINT,
                  symbol: 'WIF',
                  name: 'dogwifhat',
                  realized_pnl_usd: '200',
                  total_buy_count: 3,
                  total_sell_count: 3,
                },
              ],
            },
          },
        });
      }
      if (url.includes(`/wallets/${truncatedWallet}/pnl`)) {
        return jsonResp({
          data: {
            attributes: {
              wallet_address: truncatedWallet,
              total_realized_pnl_usd: '1800',
              total_unrealized_pnl_usd: '0',
              total_tokens: 225,
              token_stats: [
                {
                  network: 'solana',
                  address: USDC_MINT,
                  symbol: 'USD1',
                  name: 'USD1',
                  realized_pnl_usd: '1500',
                  total_buy_count: 0,
                  total_sell_count: 4,
                },
                {
                  network: 'solana',
                  address: WIF_MINT,
                  symbol: 'WIF',
                  name: 'dogwifhat',
                  realized_pnl_usd: '900',
                  total_buy_count: 4,
                  total_sell_count: 4,
                },
              ],
            },
          },
        });
      }
      return jsonResp({ data: [] });
    };

    const service = createCoinGeckoService({
      apiKey: 'cg-test-key',
      fetchFn: mockFetch,
    });

    const spotlight = await service.lookupTokenSpotlight(WIF_ADDR);
    expect(spotlight.traders.map((t) => t.wallet)).toEqual([realBuyer]);

    const completeProfile = await service.lookupWalletProfile(completeWallet);
    expect(completeProfile.realizedPnlUsd).toBe(200);
    expect(completeProfile.earnedFloor).toBe(1);
    expect(completeProfile.topToken?.symbol).toBe('WIF');

    const truncatedProfile = await service.lookupWalletProfile(truncatedWallet);
    expect(truncatedProfile.realizedPnlUsd).toBe(300);
    expect(truncatedProfile.earnedFloor).toBe(1);
  });
});
