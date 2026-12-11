import { parseSolanaAddress } from '../shared/domain.ts';
import {
  createCoinGeckoService,
  type CoinGeckoService,
  type FetchLike,
} from '../server/coingecko.ts';

export interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

export interface SqlCursorLike {
  toArray(): Record<string, unknown>[];
}

export interface SqlStorageLike {
  exec(query: string, ...bindings: unknown[]): SqlCursorLike;
}

export interface DurableObjectStateLike {
  readonly storage: {
    readonly sql: SqlStorageLike;
  };
}

export interface DurableObjectStubLike {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): DurableObjectStubLike;
}

export interface WorkerEnv {
  readonly COINGECKO_API_KEY?: string;
  readonly MAX_CREDITS_PER_PROCESS?: string;
  readonly ASSETS?: AssetsFetcher;
  readonly BLEP_CACHE?: DurableObjectNamespaceLike;
}

export interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

export interface ScheduledControllerLike {
  readonly cron: string;
  readonly scheduledTime: number;
}

const DEFAULT_MAX_CREDITS = 5_000;
const EDGE_CACHE_SECONDS = 3_600;
const FLOORS_CACHE_KEY = 'floors:latest';
const FLOORS_TTL_SECONDS = 86_400;
const LOOKUP_TTL_SECONDS = 3_600;
const GLOBAL_DO_NAME = 'global';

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

export class BlepCache {
  private readonly sql: SqlStorageLike;
  private initialized = false;

  constructor(state: DurableObjectStateLike) {
    this.sql = state.storage.sql;
  }

  private ensureTable(): void {
    if (this.initialized) {
      return;
    }
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL)',
    );
    this.initialized = true;
  }

  async fetch(request: Request): Promise<Response> {
    this.ensureTable();
    const url = new URL(request.url);
    const key = url.searchParams.get('key');
    if (!key) {
      return new Response('Missing key', { status: 400 });
    }

    const now = Date.now();
    if (request.method === 'GET') {
      const rows = this.sql
        .exec('SELECT value, expires_at FROM cache WHERE key = ?1', key)
        .toArray();
      const row = rows[0];
      if (!row || typeof row.value !== 'string' || typeof row.expires_at !== 'number') {
        return new Response(null, { status: 404 });
      }
      if (row.expires_at <= now) {
        this.sql.exec('DELETE FROM cache WHERE key = ?1', key);
        return new Response(null, { status: 404 });
      }
      return new Response(row.value, {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
    }

    if (request.method === 'PUT') {
      const ttlSeconds = parseEnvInt(url.searchParams.get('ttl') ?? undefined, LOOKUP_TTL_SECONDS);
      const value = await request.text();
      const expiresAt = now + ttlSeconds * 1000;
      this.sql.exec(
        'INSERT OR REPLACE INTO cache (key, value, expires_at) VALUES (?1, ?2, ?3)',
        key,
        value,
        expiresAt,
      );
      return new Response('ok', { status: 200 });
    }

    return new Response('Method not allowed', { status: 405 });
  }
}

async function readGlobalCache(env: WorkerEnv, key: string): Promise<string | null> {
  if (!env.BLEP_CACHE) {
    return null;
  }
  try {
    const stub = env.BLEP_CACHE.get(env.BLEP_CACHE.idFromName(GLOBAL_DO_NAME));
    const res = await stub.fetch(`https://blep-cache.internal/kv?key=${encodeURIComponent(key)}`);
    if (!res.ok) {
      return null;
    }
    return await res.text();
  } catch {
    return null;
  }
}

async function writeGlobalCache(
  env: WorkerEnv,
  key: string,
  value: string,
  ttlSeconds: number,
): Promise<void> {
  if (!env.BLEP_CACHE) {
    return;
  }
  try {
    const stub = env.BLEP_CACHE.get(env.BLEP_CACHE.idFromName(GLOBAL_DO_NAME));
    await stub.fetch(
      `https://blep-cache.internal/kv?key=${encodeURIComponent(key)}&ttl=${ttlSeconds}`,
      {
        method: 'PUT',
        body: value,
      },
    );
  } catch {}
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
  await writeGlobalCache(env, FLOORS_CACHE_KEY, JSON.stringify(snapshot), FLOORS_TTL_SECONDS);
}

export async function handleWorkerRequest(
  request: Request,
  env: WorkerEnv,
  ctx?: WorkerExecutionContext,
  options?: { readonly fetchFn?: FetchLike },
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
      cacheBound: Boolean(env.BLEP_CACHE),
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
    const stored = await readGlobalCache(env, FLOORS_CACHE_KEY);
    if (stored) {
      return rawJsonResponse(stored, EDGE_CACHE_SECONDS);
    }
    const snapshot = await service.getFloorsSnapshot();
    const serialized = JSON.stringify(snapshot);
    runInBackground(writeGlobalCache(env, FLOORS_CACHE_KEY, serialized, FLOORS_TTL_SECONDS));
    return rawJsonResponse(serialized, EDGE_CACHE_SECONDS);
  }

  const lookupKey = `lookup:${pathname}`;
  const cachedLookup = await readGlobalCache(env, lookupKey);
  if (cachedLookup) {
    return rawJsonResponse(cachedLookup, EDGE_CACHE_SECONDS);
  }

  const storeLookup = (payload: unknown): Response => {
    const serialized = JSON.stringify(payload);
    runInBackground(writeGlobalCache(env, lookupKey, serialized, LOOKUP_TTL_SECONDS));
    return rawJsonResponse(serialized, EDGE_CACHE_SECONDS);
  };

  const detailMatch = /^\/api\/wallet\/([^/]+)\/detail$/.exec(pathname);
  if (detailMatch?.[1]) {
    const rawAddress = safeDecodeSegment(detailMatch[1]);
    const wallet = rawAddress ? parseSolanaAddress(rawAddress) : null;
    if (!wallet) {
      return jsonResponse({ error: 'Invalid Solana wallet address.' }, 400);
    }
    const detail = await service.lookupWalletDetail(wallet);
    return storeLookup(detail);
  }

  const walletMatch = /^\/api\/wallet\/([^/]+)$/.exec(pathname);
  if (walletMatch?.[1]) {
    const rawAddress = safeDecodeSegment(walletMatch[1]);
    const wallet = rawAddress ? parseSolanaAddress(rawAddress) : null;
    if (!wallet) {
      return jsonResponse({ error: 'Invalid Solana wallet address.' }, 400);
    }
    const profile = await service.lookupWalletProfile(wallet);
    return storeLookup(profile);
  }

  const tokenMatch = /^\/api\/token\/([^/]+)\/traders$/.exec(pathname);
  if (tokenMatch?.[1]) {
    const rawToken = safeDecodeSegment(tokenMatch[1]);
    const tokenAddress = rawToken ? parseSolanaAddress(rawToken) : null;
    if (!tokenAddress) {
      return jsonResponse({ error: 'Invalid Solana token address.' }, 400);
    }
    const spotlight = await service.lookupTokenSpotlight(tokenAddress);
    return storeLookup(spotlight);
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
