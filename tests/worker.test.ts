import { describe, expect, test } from 'bun:test';
import {
  handleWorkerRequest,
  handleWorkerScheduled,
  type KVNamespaceLike,
} from '../src/worker/index.ts';

function createMockKv(): {
  readonly kv: KVNamespaceLike;
  readonly store: Map<string, string>;
  getReads(): number;
  getWrites(): number;
} {
  const store = new Map<string, string>();
  let reads = 0;
  let writes = 0;
  return {
    kv: {
      async get(key: string): Promise<string | null> {
        reads += 1;
        return store.get(key) ?? null;
      },
      async put(key: string, value: string): Promise<void> {
        writes += 1;
        store.set(key, value);
      },
    },
    store,
    getReads: () => reads,
    getWrites: () => writes,
  };
}

describe('Cloudflare Worker adapter', () => {
  test('scheduled cron seeds floors into KV once and /api/floors serves KV with zero CoinGecko calls', async () => {
    const mockKv = createMockKv();
    let outboundCalls = 0;
    const mockFetch = async (): Promise<Response> => {
      outboundCalls += 1;
      return new Response(JSON.stringify({ data: [], included: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const env = {
      COINGECKO_API_KEY: 'test-key',
      BLEP_KV: mockKv.kv,
    };

    await handleWorkerScheduled(env, { fetchFn: mockFetch });
    expect(mockKv.getWrites()).toBe(1);
    expect(mockKv.store.has('floors:latest')).toBe(true);
    const callsAfterCron = outboundCalls;
    expect(callsAfterCron).toBe(2);

    const res1 = await handleWorkerRequest(
      new Request('https://blepblep.workers.dev/api/floors'),
      env,
      undefined,
      { fetchFn: mockFetch, edgeCache: null },
    );
    const res2 = await handleWorkerRequest(
      new Request('https://blepblep.workers.dev/api/floors'),
      env,
      undefined,
      { fetchFn: mockFetch, edgeCache: null },
    );
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    expect(outboundCalls).toBe(callsAfterCron);
  });

  test('caches per-wallet lookups globally in KV and delegates non-API routes to ASSETS', async () => {
    const mockKv = createMockKv();
    const waitPromises: Promise<unknown>[] = [];
    const ctx = {
      waitUntil(promise: Promise<unknown>): void {
        waitPromises.push(promise);
      },
    };

    let assetHits = 0;
    let outboundCalls = 0;
    const wallet = '6u9jyRaT1UEWeZR7CLe9CZ5NgX96n1Txmu9Thb9nHmy5';
    const mockFetch = async (): Promise<Response> => {
      outboundCalls += 1;
      return new Response(
        JSON.stringify({
          data: {
            attributes: {
              wallet_address: wallet,
              total_realized_pnl_usd: '125000',
              total_unrealized_pnl_usd: '0',
              total_tokens: 1,
              token_stats: [
                {
                  network: 'solana',
                  address: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
                  symbol: 'WIF',
                  name: 'dogwifhat',
                  realized_pnl_usd: '125000',
                  total_buy_count: 3,
                  total_sell_count: 3,
                },
              ],
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const env = {
      COINGECKO_API_KEY: 'test-key',
      BLEP_KV: mockKv.kv,
      ASSETS: {
        async fetch(): Promise<Response> {
          assetHits += 1;
          return new Response('<html>blepblep</html>', {
            headers: { 'content-type': 'text/html' },
          });
        },
      },
    };

    const indexRes = await handleWorkerRequest(new Request('https://blepblep.workers.dev/'), env, ctx, {
      edgeCache: null,
    });
    expect(indexRes.status).toBe(200);
    expect(assetHits).toBe(1);

    const healthRes = await handleWorkerRequest(
      new Request('https://blepblep.workers.dev/api/health'),
      env,
      ctx,
      { edgeCache: null },
    );
    const health = (await healthRes.json()) as { ok: boolean; kvBound: boolean };
    expect(health.ok).toBe(true);
    expect(health.kvBound).toBe(true);

    const w1 = await handleWorkerRequest(
      new Request(`https://blepblep.workers.dev/api/wallet/${wallet}`),
      env,
      ctx,
      { fetchFn: mockFetch, edgeCache: null },
    );
    await Promise.all(waitPromises);
    expect(w1.status).toBe(200);
    expect(outboundCalls).toBe(1);

    const w2 = await handleWorkerRequest(
      new Request(`https://blepblep.workers.dev/api/wallet/${wallet}`),
      env,
      ctx,
      { fetchFn: mockFetch, edgeCache: null },
    );
    expect(w2.status).toBe(200);
    expect(outboundCalls).toBe(1);

    const badWallet = await handleWorkerRequest(
      new Request('https://blepblep.workers.dev/api/wallet/not-valid'),
      env,
      ctx,
      { edgeCache: null },
    );
    expect(badWallet.status).toBe(400);

    const badToken = await handleWorkerRequest(
      new Request('https://blepblep.workers.dev/api/token/not-valid/traders'),
      env,
      ctx,
      { edgeCache: null },
    );
    expect(badToken.status).toBe(400);
  });
});
