import { describe, expect, test } from 'bun:test';
import {
  BlepCache,
  handleWorkerRequest,
  handleWorkerScheduled,
  type DurableObjectNamespaceLike,
} from '../src/worker/index.ts';

function createMockCacheNamespace(): {
  readonly ns: DurableObjectNamespaceLike;
  readonly rows: Map<string, { value: string; expires_at: number }>;
} {
  const rows = new Map<string, { value: string; expires_at: number }>();
  const cacheObj = new BlepCache({
    storage: {
      sql: {
        exec(query: string, ...bindings: unknown[]) {
          if (query.startsWith('SELECT')) {
            const key = String(bindings[0]);
            const entry = rows.get(key);
            return { toArray: () => (entry ? [entry] : []) };
          }
          if (query.startsWith('INSERT')) {
            rows.set(String(bindings[0]), {
              value: String(bindings[1]),
              expires_at: Number(bindings[2]),
            });
            return { toArray: () => [] };
          }
          if (query.startsWith('DELETE')) {
            rows.delete(String(bindings[0]));
            return { toArray: () => [] };
          }
          return { toArray: () => [] };
        },
      },
    },
  });

  return {
    rows,
    ns: {
      idFromName: (name: string) => name,
      get: () => ({
        fetch: (input: Request | string, init?: RequestInit) =>
          cacheObj.fetch(typeof input === 'string' ? new Request(input, init) : input),
      }),
    },
  };
}

describe('Cloudflare Worker adapter with SQLite Durable Object cache', () => {
  test('scheduled cron seeds floors into BlepCache once and /api/floors serves from SQLite with zero CoinGecko calls', async () => {
    const mockCache = createMockCacheNamespace();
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
      BLEP_CACHE: mockCache.ns,
    };

    await handleWorkerScheduled(env, { fetchFn: mockFetch });
    expect(mockCache.rows.has('floors:latest')).toBe(true);
    const callsAfterCron = outboundCalls;
    expect(callsAfterCron).toBe(2);

    const res1 = await handleWorkerRequest(
      new Request('https://blepblep.workers.dev/api/floors'),
      env,
      undefined,
      { fetchFn: mockFetch },
    );
    const res2 = await handleWorkerRequest(
      new Request('https://blepblep.workers.dev/api/floors'),
      env,
      undefined,
      { fetchFn: mockFetch },
    );
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    expect(outboundCalls).toBe(callsAfterCron);
  });

  test('caches per-wallet lookups globally in BlepCache and delegates non-API routes to ASSETS', async () => {
    const mockCache = createMockCacheNamespace();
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
      BLEP_CACHE: mockCache.ns,
      ASSETS: {
        async fetch(): Promise<Response> {
          assetHits += 1;
          return new Response('<html>blepblep</html>', {
            headers: { 'content-type': 'text/html' },
          });
        },
      },
    };

    const indexRes = await handleWorkerRequest(new Request('https://blepblep.workers.dev/'), env, ctx);
    expect(indexRes.status).toBe(200);
    expect(assetHits).toBe(1);

    const healthRes = await handleWorkerRequest(
      new Request('https://blepblep.workers.dev/api/health'),
      env,
      ctx,
    );
    const health = (await healthRes.json()) as { ok: boolean; cacheBound: boolean };
    expect(health.ok).toBe(true);
    expect(health.cacheBound).toBe(true);

    const w1 = await handleWorkerRequest(
      new Request(`https://blepblep.workers.dev/api/wallet/${wallet}`),
      env,
      ctx,
      { fetchFn: mockFetch },
    );
    await Promise.all(waitPromises);
    expect(w1.status).toBe(200);
    expect(outboundCalls).toBe(1);

    const w2 = await handleWorkerRequest(
      new Request(`https://blepblep.workers.dev/api/wallet/${wallet}`),
      env,
      ctx,
      { fetchFn: mockFetch },
    );
    expect(w2.status).toBe(200);
    expect(outboundCalls).toBe(1);

    const badWallet = await handleWorkerRequest(
      new Request('https://blepblep.workers.dev/api/wallet/not-valid'),
      env,
      ctx,
    );
    expect(badWallet.status).toBe(400);

    const badToken = await handleWorkerRequest(
      new Request('https://blepblep.workers.dev/api/token/not-valid/traders'),
      env,
      ctx,
    );
    expect(badToken.status).toBe(400);
  });
});
