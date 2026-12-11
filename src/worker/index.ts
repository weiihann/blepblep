import { parseSolanaAddress } from '../shared/domain.ts';
import {
  createCoinGeckoService,
  type CoinGeckoService,
  type FetchLike,
} from '../server/coingecko.ts';

export interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerEnv {
  readonly COINGECKO_API_KEY?: string;
  readonly MAX_CREDITS_PER_PROCESS?: string;
  readonly ASSETS?: AssetsFetcher;
}

export interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

interface EdgeCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

const DEFAULT_MAX_CREDITS = 5_000;
const EDGE_CACHE_SECONDS = 3_600;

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
      creditsSpent: stats.creditsSpent,
      cachedProfiles: stats.cachedProfiles,
      cachedDetails: stats.cachedDetails,
      cachedTokens: stats.cachedTokens,
      seededAt: stats.seededAt,
    });
  }

  const edgeCache = options?.edgeCache !== undefined ? options.edgeCache : getDefaultEdgeCache();
  const cacheKeyRequest = new Request(`${url.origin}${pathname}`, { method: 'GET' });
  if (edgeCache) {
    const hit = await edgeCache.match(cacheKeyRequest);
    if (hit) {
      return hit;
    }
  }

  const storeEdgeCache = (response: Response): Response => {
    if (edgeCache && response.ok) {
      const writePromise = edgeCache.put(cacheKeyRequest, response.clone()).catch(() => {});
      if (ctx) {
        ctx.waitUntil(writePromise);
      }
    }
    return response;
  };

  if (pathname === '/api/floors') {
    const snapshot = await service.getFloorsSnapshot();
    return storeEdgeCache(jsonResponse(snapshot, 200, EDGE_CACHE_SECONDS));
  }

  const detailMatch = /^\/api\/wallet\/([^/]+)\/detail$/.exec(pathname);
  if (detailMatch?.[1]) {
    const rawAddress = safeDecodeSegment(detailMatch[1]);
    const wallet = rawAddress ? parseSolanaAddress(rawAddress) : null;
    if (!wallet) {
      return jsonResponse({ error: 'Invalid Solana wallet address.' }, 400);
    }
    const detail = await service.lookupWalletDetail(wallet);
    return storeEdgeCache(jsonResponse(detail, 200, EDGE_CACHE_SECONDS));
  }

  const walletMatch = /^\/api\/wallet\/([^/]+)$/.exec(pathname);
  if (walletMatch?.[1]) {
    const rawAddress = safeDecodeSegment(walletMatch[1]);
    const wallet = rawAddress ? parseSolanaAddress(rawAddress) : null;
    if (!wallet) {
      return jsonResponse({ error: 'Invalid Solana wallet address.' }, 400);
    }
    const profile = await service.lookupWalletProfile(wallet);
    return storeEdgeCache(jsonResponse(profile, 200, EDGE_CACHE_SECONDS));
  }

  const tokenMatch = /^\/api\/token\/([^/]+)\/traders$/.exec(pathname);
  if (tokenMatch?.[1]) {
    const rawToken = safeDecodeSegment(tokenMatch[1]);
    const tokenAddress = rawToken ? parseSolanaAddress(rawToken) : null;
    if (!tokenAddress) {
      return jsonResponse({ error: 'Invalid Solana token address.' }, 400);
    }
    const spotlight = await service.lookupTokenSpotlight(tokenAddress);
    return storeEdgeCache(jsonResponse(spotlight, 200, EDGE_CACHE_SECONDS));
  }

  return jsonResponse({ error: 'Not found' }, 404);
}

export default {
  fetch(request: Request, env: WorkerEnv, ctx: WorkerExecutionContext): Promise<Response> {
    return handleWorkerRequest(request, env, ctx);
  },
};
