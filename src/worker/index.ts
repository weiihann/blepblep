import { parseSolanaAddress } from '../shared/domain.ts';
import {
  createCoinGeckoService,
  type CoinGeckoService,
  type FetchLike,
} from '../server/coingecko.ts';

export interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

export interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { readonly expirationTtl?: number }): Promise<void>;
}

export interface WorkerEnv {
  readonly COINGECKO_API_KEY?: string;
  readonly MAX_CREDITS_PER_PROCESS?: string;
  readonly ASSETS?: AssetsFetcher;
  readonly BLEP_KV?: KVNamespaceLike;
}

export interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

export interface ScheduledControllerLike {
  readonly cron: string;
  readonly scheduledTime: number;
}

interface EdgeCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

const DEFAULT_MAX_CREDITS = 5_000;
const EDGE_CACHE_SECONDS = 3_600;
const FLOORS_KV_KEY = 'floors:latest';
const FLOORS_KV_TTL_SECONDS = 86_400;
const LOOKUP_KV_TTL_SECONDS = 3_600;

function parseEnvInt(raw: string | undefined, fallback: number): number {
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function safeDecodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

function jsonResponse(body: unknown, status = 200, cacheSeconds = 0): Response {
  const cacheControl =
    cacheSeconds > 0
      ? `public, max-age=${cacheSeconds}, s-maxage=${cacheSeconds}`
      : 'no-store';
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': cacheControl,
    },
  });
}

function rawJsonResponse(jsonText: string, cacheSeconds = EDGE_CACHE_SECONDS): Response {
  return new Response(jsonText, {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': `public, max-age=${cacheSeconds}, s-maxage=${cacheSeconds}`,
    },
  });
}

function getDefaultEdgeCache(): EdgeCache | null {
  const scope = globalThis as { readonly caches?: { readonly default?: EdgeCache } };
  return scope.caches?.default ?? null;
}

let cachedServiceKey: string | null = null;
let cachedService: CoinGeckoService | null = null;

function resolveService(
  env: WorkerEnv,
  fetchFn?: FetchLike,
): CoinGeckoService {
  const apiKey = env.COINGECKO_API_KEY ?? '';
  const maxCredits = parseEnvInt(env.MAX_CREDITS_PER_PROCESS, DEFAULT_MAX_CREDITS);
  const cacheKey = `${apiKey.length}:${apiKey.slice(0, 6)}:${maxCredits}`;
  if (!fetchFn && cachedService && cachedServiceKey === cacheKey) {
    return cachedService;
  }
  const service = createCoinGeckoService({
    apiKey,
    maxCredits,
    fetchFn,
  });
  if (!fetchFn) {
    cachedService = service;
    cachedServiceKey = cacheKey;
  }
  return service;
}

export async function handleWorkerScheduled(
  env: WorkerEnv,
  options?: { readonly fetchFn?: FetchLike },
): Promise<void> {
  const service = resolveService(env, options?.fetchFn);
  const snapshot = await service.refreshSeed();
  if (env.BLEP_KV) {
    await env.BLEP_KV.put(FLOORS_KV_KEY, JSON.stringify(snapshot), {
      expirationTtl: FLOORS_KV_TTL_SECONDS,
    });
  }
}

export async function handleWorkerRequest(
  request: Request,
  env: WorkerEnv,
  ctx?: WorkerExecutionContext,
  options?: { readonly fetchFn?: FetchLike; readonly edgeCache?: EdgeCache | null },
): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;

  if (!pathname.startsWith('/api/')) {
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return jsonResponse({ error: 'Not found' }, 404);
  }

  if (request.method !== 'GET') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const service = resolveService(env, options?.fetchFn);

  if (pathname === '/api/health') {
    const stats = service.getStats();
    return jsonResponse({
      ok: true,
      mode: stats.mode,
      kvBound: Boolean(env.BLEP_KV),
      creditsSpent: stats.creditsSpent,
      cachedProfiles: stats.cachedProfiles,
      cachedDetails: stats.cachedDetails,
      cachedTokens: stats.cachedTokens,
      seededAt: stats.seededAt,
    });
  }

  const runInBackground = (promise: Promise<unknown>): void => {
    const safe = promise.catch(() => {});
    if (ctx) {
      ctx.waitUntil(safe);
    }
  };

  if (pathname === '/api/floors') {
    if (env.BLEP_KV) {
      const stored = await env.BLEP_KV.get(FLOORS_KV_KEY);
      if (stored) {
        return rawJsonResponse(stored, EDGE_CACHE_SECONDS);
      }
      const snapshot = await service.getFloorsSnapshot();
      const serialized = JSON.stringify(snapshot);
      runInBackground(
        env.BLEP_KV.put(FLOORS_KV_KEY, serialized, { expirationTtl: FLOORS_KV_TTL_SECONDS }),
      );
      return rawJsonResponse(serialized, EDGE_CACHE_SECONDS);
    }

    const snapshot = await service.getFloorsSnapshot();
    return jsonResponse(snapshot, 200, EDGE_CACHE_SECONDS);
  }

  const edgeCache = options?.edgeCache !== undefined ? options.edgeCache : getDefaultEdgeCache();
  const cacheKeyRequest = new Request(`${url.origin}${pathname}`, { method: 'GET' });
  if (edgeCache) {
    const hit = await edgeCache.match(cacheKeyRequest);
    if (hit) {
      return hit;
    }
  }

  const kvKey = `lookup:${pathname}`;
  if (env.BLEP_KV) {
    const kvHit = await env.BLEP_KV.get(kvKey);
    if (kvHit) {
      const response = rawJsonResponse(kvHit, EDGE_CACHE_SECONDS);
      if (edgeCache) {
        runInBackground(edgeCache.put(cacheKeyRequest, response.clone()));
      }
      return response;
    }
  }

  const storeCaches = (payload: unknown): Response => {
    const serialized = JSON.stringify(payload);
    const response = rawJsonResponse(serialized, EDGE_CACHE_SECONDS);
    if (env.BLEP_KV) {
      runInBackground(
        env.BLEP_KV.put(kvKey, serialized, { expirationTtl: LOOKUP_KV_TTL_SECONDS }),
      );
    }
    if (edgeCache) {
      runInBackground(edgeCache.put(cacheKeyRequest, response.clone()));
    }
    return response;
  };

  const detailMatch = /^\/api\/wallet\/([^/]+)\/detail$/.exec(pathname);
  if (detailMatch?.[1]) {
    const rawAddress = safeDecodeSegment(detailMatch[1]);
    const wallet = rawAddress ? parseSolanaAddress(rawAddress) : null;
    if (!wallet) {
      return jsonResponse({ error: 'Invalid Solana wallet address.' }, 400);
    }
    const detail = await service.lookupWalletDetail(wallet);
    return storeCaches(detail);
  }

  const walletMatch = /^\/api\/wallet\/([^/]+)$/.exec(pathname);
  if (walletMatch?.[1]) {
    const rawAddress = safeDecodeSegment(walletMatch[1]);
    const wallet = rawAddress ? parseSolanaAddress(rawAddress) : null;
    if (!wallet) {
      return jsonResponse({ error: 'Invalid Solana wallet address.' }, 400);
    }
    const profile = await service.lookupWalletProfile(wallet);
    return storeCaches(profile);
  }

  const tokenMatch = /^\/api\/token\/([^/]+)\/traders$/.exec(pathname);
  if (tokenMatch?.[1]) {
    const rawToken = safeDecodeSegment(tokenMatch[1]);
    const tokenAddress = rawToken ? parseSolanaAddress(rawToken) : null;
    if (!tokenAddress) {
      return jsonResponse({ error: 'Invalid Solana token address.' }, 400);
    }
    const spotlight = await service.lookupTokenSpotlight(tokenAddress);
    return storeCaches(spotlight);
  }

  return jsonResponse({ error: 'Not found' }, 404);
}

export default {
  fetch(request: Request, env: WorkerEnv, ctx: WorkerExecutionContext): Promise<Response> {
    return handleWorkerRequest(request, env, ctx);
  },
  scheduled(
    _controller: ScheduledControllerLike,
    env: WorkerEnv,
    ctx: WorkerExecutionContext,
  ): void {
    ctx.waitUntil(handleWorkerScheduled(env));
  },
};
