import { describe, expect, test } from 'bun:test';
import { handleWorkerRequest } from '../src/worker/index.ts';

describe('Cloudflare Worker adapter', () => {
  test('serves API routes with edge caching and delegates non-API requests to ASSETS', async () => {
    const cacheStore = new Map<string, Response>();
    let cacheWrites = 0;
    const edgeCache = {
      async match(req: Request): Promise<Response | undefined> {
        return cacheStore.get(req.url)?.clone();
      },
      async put(req: Request, res: Response): Promise<void> {
        cacheWrites += 1;
        cacheStore.set(req.url, res);
      },
    };

    const waitPromises: Promise<unknown>[] = [];
    const ctx = {
      waitUntil(promise: Promise<unknown>): void {
        waitPromises.push(promise);
      },
    };

    let assetHits = 0;
    const env = {
      COINGECKO_API_KEY: '',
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
      edgeCache,
    });
    expect(indexRes.status).toBe(200);
    expect(assetHits).toBe(1);

    const healthRes = await handleWorkerRequest(
      new Request('https://blepblep.workers.dev/api/health'),
      env,
      ctx,
      { edgeCache },
    );
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; mode: string };
    expect(health.ok).toBe(true);
    expect(health.mode).toBe('sample');

    const floors1 = await handleWorkerRequest(
      new Request('https://blepblep.workers.dev/api/floors'),
      env,
      ctx,
      { edgeCache },
    );
    await Promise.all(waitPromises);
    expect(floors1.status).toBe(200);
    expect(floors1.headers.get('cache-control')).toContain('max-age=3600');
    expect(cacheWrites).toBe(1);

    const floors2 = await handleWorkerRequest(
      new Request('https://blepblep.workers.dev/api/floors'),
      env,
      ctx,
      { edgeCache },
    );
    expect(floors2.status).toBe(200);
    expect(cacheWrites).toBe(1);

    const badWallet = await handleWorkerRequest(
      new Request('https://blepblep.workers.dev/api/wallet/not-valid'),
      env,
      ctx,
      { edgeCache },
    );
    expect(badWallet.status).toBe(400);

    const badToken = await handleWorkerRequest(
      new Request('https://blepblep.workers.dev/api/token/not-valid/traders'),
      env,
      ctx,
      { edgeCache },
    );
    expect(badToken.status).toBe(400);
  });
});
