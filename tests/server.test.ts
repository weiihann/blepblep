import { describe, expect, test } from 'bun:test';
import {
  FLOOR_IDS,
  type FloorsResponse,
  type TokenSpotlightResponse,
  type WalletDetail,
  type WalletProfile,
} from '../src/shared/domain.ts';
import { createApp } from '../src/server/index.ts';
import type { FetchLike } from '../src/server/coingecko.ts';

const VALID_WALLET = 'u6PJ8DtQuPFnfmwHbGFULQ4u4EgjDiyYKjVEsynXq2w';
const VALID_TOKEN = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm';
const INVALID_ADDRESS = 'not-a-solana-address';

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('stateless HTTP server API routes', () => {
  test('serves /api/health, /api/floors, /api/wallet/*, and /api/token/*/traders in sample mode and validates addresses', async () => {
    const app = createApp({ apiKey: '', enableRefreshTimer: false });

    const healthRes = await app.handleRequest(new Request('http://localhost/api/health'));
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as Record<string, unknown>;
    expect(health.ok).toBe(true);
    expect(health.mode).toBe('sample');
    expect(health.creditsSpent).toBe(0);
    expect(health.cachedProfiles).toBe(0);
    expect(health.cachedDetails).toBe(0);
    expect(health.cachedTokens).toBe(0);
    expect('onlineCounts' in health).toBe(false);

    const floorsRes = await app.handleRequest(new Request('http://localhost/api/floors'));
    expect(floorsRes.status).toBe(200);
    const floors = (await floorsRes.json()) as FloorsResponse;
    expect(floors.source).toBe('sample');
    expect(floors.floors.length).toBe(5);
    expect('onlineCounts' in floors).toBe(false);
    for (const floorId of FLOOR_IDS) {
      expect(floors.npcsByFloor[floorId].length).toBe(5);
    }

    const walletRes = await app.handleRequest(
      new Request(`http://localhost/api/wallet/${VALID_WALLET}`),
    );
    expect(walletRes.status).toBe(200);
    const profile = (await walletRes.json()) as WalletProfile;
    expect(profile.wallet as string).toBe(VALID_WALLET);
    expect(profile.source).toBe('sample');

    const badWalletRes = await app.handleRequest(
      new Request(`http://localhost/api/wallet/${INVALID_ADDRESS}`),
    );
    expect(badWalletRes.status).toBe(400);

    const detailRes = await app.handleRequest(
      new Request(`http://localhost/api/wallet/${VALID_WALLET}/detail`),
    );
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as WalletDetail;
    expect(detail.profile.wallet as string).toBe(VALID_WALLET);
    expect(Array.isArray(detail.balances)).toBe(true);
    expect(Array.isArray(detail.recentSwaps)).toBe(true);

    const badDetailRes = await app.handleRequest(
      new Request(`http://localhost/api/wallet/${INVALID_ADDRESS}/detail`),
    );
    expect(badDetailRes.status).toBe(400);

    const tokenRes = await app.handleRequest(
      new Request(`http://localhost/api/token/${VALID_TOKEN}/traders`),
    );
    expect(tokenRes.status).toBe(200);
    const spotlight = (await tokenRes.json()) as TokenSpotlightResponse;
    expect(spotlight.tokenAddress as string).toBe(VALID_TOKEN);
    expect(spotlight.symbol).toBe('WIF');
    expect(spotlight.traders.length).toBeGreaterThan(0);

    const badTokenRes = await app.handleRequest(
      new Request(`http://localhost/api/token/${INVALID_ADDRESS}/traders`),
    );
    expect(badTokenRes.status).toBe(400);

    const badEncodingRes = await app.handleRequest(
      new Request('http://localhost/api/token/%E0%A4%A/traders'),
    );
    expect(badEncodingRes.status).toBe(400);

    const unknownApiRes = await app.handleRequest(new Request('http://localhost/api/unknown'));
    expect(unknownApiRes.status).toBe(404);

    const healthAfterRes = await app.handleRequest(new Request('http://localhost/api/health'));
    const healthAfter = (await healthAfterRes.json()) as Record<string, unknown>;
    expect(healthAfter.cachedProfiles).toBe(1);
    expect(healthAfter.cachedDetails).toBe(1);
    expect(healthAfter.cachedTokens).toBe(1);
  });

  test('serves live mocked /api/token/:address/traders over HTTP and reports cachedTokens on /api/health', async () => {
    const mockFetch: FetchLike = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes(`/tokens/${VALID_TOKEN}/top_traders`)) {
        return jsonResp({
          data: {
            attributes: {
              traders: [
                {
                  address: VALID_WALLET,
                  realized_pnl_usd: '185000',
                  total_buy_usd: '50000',
                  total_sell_usd: '235000',
                  total_buy_count: 5,
                  total_sell_count: 4,
                },
              ],
            },
          },
        });
      }
      if (url.endsWith(`/tokens/${VALID_TOKEN}`)) {
        return jsonResp({
          data: {
            attributes: {
              address: VALID_TOKEN,
              symbol: 'WIF',
              name: 'dogwifhat',
              price_usd: '1.85',
              volume_usd: { h24: '50000000' },
            },
          },
        });
      }
      return jsonResp({ error: 'not found' }, 404);
    };

    const app = createApp({
      apiKey: 'cg-test-key',
      fetchFn: mockFetch,
      enableRefreshTimer: false,
    });
    const server = app.start(0);
    try {
      const base = `http://127.0.0.1:${server.port}`;
      const res = await fetch(`${base}/api/token/${VALID_TOKEN}/traders`);
      expect(res.status).toBe(200);
      const spotlight = (await res.json()) as TokenSpotlightResponse;
      expect(spotlight.source).toBe('live-coingecko');
      expect(spotlight.symbol).toBe('WIF');
      expect(spotlight.priceUsd).toBe(1.85);
      expect(spotlight.traders.length).toBe(1);
      expect(spotlight.countsByFloor[5]).toBe(1);

      const healthRes = await fetch(`${base}/api/health`);
      const health = (await healthRes.json()) as Record<string, unknown>;
      expect(health.ok).toBe(true);
      expect(health.mode).toBe('live');
      expect(health.creditsSpent).toBe(2);
      expect(health.cachedTokens).toBe(1);
    } finally {
      app.stop();
    }
  });
});
