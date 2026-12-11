import { describe, expect, test } from 'bun:test';
import {
  FLOOR_IDS,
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

const WIF_MINT = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm';
const BONK_MINT = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const LEGACY_404_MINT = '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R';
const WSOL_MINT = 'So11111111111111111111111111111111111111112';
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

const WHALE_HUMAN = addr('u6PJ8DtQuPFnfmwHbGFULQ4u4EgjDiyYKjVEsynXq2w');
const WHALE_BOT = addr('28RWPC6XPxSxUVjd27KiNRtcHVxKtd6cjms7eBcxiqdV');
const SKYDECK_HUMAN = addr('9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin');
const TRADING_HUMAN = addr('HN7cABqLq46Es1jh92dQQisAq662SmxELLLsHHe4YWrH');
const LOBBY_WALLET = addr('vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg');
const ZERO_TRADE_WALLET = addr('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');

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
  test('filters out wSOL and stablecoins, skips 404 tokens, tags bots, and pads empty floors', async () => {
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
                  total_buy_count: 14,
                  total_sell_count: 9,
                  explorer_url: `https://solscan.io/account/${WHALE_HUMAN}`,
                },
                {
                  rank: 3,
                  address: SKYDECK_HUMAN,
                  label: 'SkyPilot',
                  realized_pnl_usd: '42500.00',
                  unrealized_pnl_usd: null,
                  total_buy_count: 25,
                  total_sell_count: 22,
                  explorer_url: `https://solscan.io/account/${SKYDECK_HUMAN}`,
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
                  total_buy_count: 18,
                  total_sell_count: 14,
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
    expect(requestedUrls.length).toBe(4);
    expect(requestedUrls.some((url) => url.includes(WSOL_MINT))).toBe(false);
    expect(requestedUrls.some((url) => url.includes(USDC_MINT))).toBe(false);
    expect(requestedUrls.some((url) => url.includes('/wallets/'))).toBe(false);

    expect(snapshot.source).toBe('live-coingecko');
    expect(snapshot.trendingPools.map((p) => p.symbol)).toEqual(['WIF', 'RAY', 'BONK']);

    const floor5 = snapshot.npcsByFloor[5];
    expect(floor5[0]?.wallet).toBe(WHALE_HUMAN);
    expect(floor5[0]?.isAutomated).toBe(false);
    expect(floor5[1]?.wallet).toBe(WHALE_BOT);
    expect(floor5[1]?.isAutomated).toBe(true);
    expect(floor5[1]?.unrealizedPnlUsd).toBeNull();

    for (const floorId of FLOOR_IDS) {
      expect(snapshot.npcsByFloor[floorId].length).toBeGreaterThanOrEqual(4);
      for (const npc of snapshot.npcsByFloor[floorId]) {
        expect(parseSolanaAddress(npc.wallet)).not.toBeNull();
      }
    }
    expect(snapshot.npcsByFloor[1].every((npc) => npc.source === 'sample')).toBe(true);

    const f5Preset = snapshot.presets.find((p) => p.floorHint === 5);
    const f4Preset = snapshot.presets.find((p) => p.floorHint === 4);
    const f3Preset = snapshot.presets.find((p) => p.floorHint === 3);
    const f1Preset = snapshot.presets.find((p) => p.floorHint === 1);
    expect(f5Preset?.wallet).toBe(WHALE_HUMAN);
    expect(f4Preset?.wallet).toBe(SKYDECK_HUMAN);
    expect(f3Preset?.wallet).toBe(TRADING_HUMAN);
    expect(f1Preset).toBeDefined();

    now += 59 * 60 * 1000;
    await service.getFloorsSnapshot();
    expect(requestedUrls.length).toBe(4);

    now += 2 * 60 * 1000;
    await service.getFloorsSnapshot();
    expect(requestedUrls.length).toBe(8);
  });
});

describe('CoinGecko per-wallet profile, detail, cache, and credit safety', () => {
  test('parses wallet PnL, balances, and trades, caches for 60 minutes, and handles 0-trade wallets', async () => {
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
                  total_buy_count: 10,
                  total_sell_count: 8,
                },
                {
                  network: 'solana',
                  address: LEGACY_404_MINT,
                  name: 'Raydium',
                  symbol: 'RAY',
                  realized_pnl_usd: '-5000.00',
                  unrealized_pnl_usd: null,
                  total_buy_count: 2,
                  total_sell_count: 2,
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
    expect(profile.topToken?.symbol).toBe('WIF');
    expect(profile.worstToken?.symbol).toBe('RAY');
    expect(profile.source).toBe('live-coingecko');
    expect(requestedUrls.length).toBe(1);

    const detail = await service.lookupWalletDetail(WHALE_HUMAN);
    expect(requestedUrls.length).toBe(3);
    expect(detail.totalBalanceUsd).toBe(52_400.5);
    expect(detail.balances[0]?.symbol).toBe('WIF');
    expect(detail.balances[1]?.h24ChangePct).toBeNull();
    expect(detail.recentSwaps.length).toBe(1);
    expect(detail.recentSwaps[0]?.poolDex).toBe('raydium');
    expect(detail.tokenStats.length).toBe(3);

    now += 30 * 60 * 1000;
    await service.lookupWalletProfile(WHALE_HUMAN);
    await service.lookupWalletDetail(WHALE_HUMAN);
    expect(requestedUrls.length).toBe(3);

    const zeroProfile = await service.lookupWalletProfile(ZERO_TRADE_WALLET);
    expect(zeroProfile.realizedPnlUsd).toBe(0);
    expect(zeroProfile.earnedFloor).toBe(2);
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
      expect(snapshot.npcsByFloor[floorId].length).toBeGreaterThanOrEqual(4);
      for (const npc of snapshot.npcsByFloor[floorId]) {
        expect(npc.source).toBe('sample');
        expect(npc.isSample).toBe(true);
        expect(parseSolanaAddress(npc.wallet)).not.toBeNull();
      }
    }

    const profile = await service.lookupWalletProfile(WHALE_HUMAN);
    const detail = await service.lookupWalletDetail(WHALE_HUMAN);
    expect(fetchCalls).toBe(0);
    expect(profile.source).toBe('sample');
    expect(profile.isSample).toBe(true);
    expect(detail.profile.wallet).toBe(WHALE_HUMAN);
    expect(detail.balances).toEqual([]);
    expect(detail.recentSwaps).toEqual([]);
  });
});
