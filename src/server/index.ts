import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { Server } from 'bun';
import { parseSolanaAddress } from '../shared/domain.ts';
import {
  SEED_REFRESH_INTERVAL_MS,
  createCoinGeckoService,
  type CoinGeckoService,
  type FetchLike,
} from './coingecko.ts';

export interface AppOptions {
  readonly port?: number;
  readonly apiKey?: string;
  readonly maxCredits?: number;
  readonly distDir?: string;
  readonly fetchFn?: FetchLike;
  readonly nowFn?: () => number;
  readonly seedIntervalMs?: number;
  readonly enableRefreshTimer?: boolean;
}

export interface BlepApp {
  readonly service: CoinGeckoService;
  start(portOverride?: number): Server<undefined>;
  stop(): void;
  handleRequest(req: Request): Promise<Response>;
}

const DEFAULT_PORT = 8788;
const DEFAULT_MAX_CREDITS = 5_000;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function parseEnvInt(raw: string | undefined, fallback: number): number {
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function safeDecodeSegment(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

async function isRegularFile(filePath: string): Promise<boolean> {
  try {
    const info = await stat(filePath);
    return info.isFile();
  } catch {
    return false;
  }
}

export function createApp(options: AppOptions = {}): BlepApp {
  const port = options.port ?? parseEnvInt(process.env.PORT, DEFAULT_PORT);
  const apiKey = options.apiKey ?? process.env.COINGECKO_API_KEY ?? '';
  const maxCredits =
    options.maxCredits ?? parseEnvInt(process.env.MAX_CREDITS_PER_PROCESS, DEFAULT_MAX_CREDITS);
  const distDir = path.resolve(options.distDir ?? 'dist');
  const seedIntervalMs = options.seedIntervalMs ?? SEED_REFRESH_INTERVAL_MS;
  const enableRefreshTimer = options.enableRefreshTimer ?? true;

  const service = createCoinGeckoService({
    apiKey,
    maxCredits,
    fetchFn: options.fetchFn,
    nowFn: options.nowFn,
  });

  let runningServer: Server<undefined> | null = null;
  let refreshTimer: ReturnType<typeof setInterval> | null = null;

  async function serveStatic(pathname: string): Promise<Response> {
    const decodedPath = safeDecodeSegment(pathname);
    if (decodedPath === null) {
      return new Response('Bad request', { status: 400 });
    }

    const relative = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
    const candidate = path.resolve(distDir, relative);
    const insideDist =
      candidate === distDir || candidate.startsWith(`${distDir}${path.sep}`);

    if (!insideDist) {
      return new Response('Forbidden', { status: 403 });
    }

    if (await isRegularFile(candidate)) {
      return new Response(Bun.file(candidate));
    }

    if (path.extname(decodedPath) === '') {
      const indexFile = path.join(distDir, 'index.html');
      if (await isRegularFile(indexFile)) {
        return new Response(Bun.file(indexFile));
      }
    }

    return new Response('Not found', { status: 404 });
  }

  async function handleRequest(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const { pathname } = url;

    if (req.method === 'GET' && pathname === '/api/health') {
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

    if (req.method === 'GET' && pathname === '/api/floors') {
      const snapshot = await service.getFloorsSnapshot();
      return jsonResponse(snapshot);
    }

    if (req.method === 'GET' && pathname.startsWith('/api/wallet/')) {
      const rest = pathname.slice('/api/wallet/'.length);
      const segments = rest.split('/').filter(Boolean);

      if (segments.length === 1) {
        const decoded = safeDecodeSegment(segments[0] ?? '');
        const wallet = decoded ? parseSolanaAddress(decoded) : null;
        if (!wallet) {
          return jsonResponse({ error: 'Invalid Solana wallet address' }, 400);
        }
        const profile = await service.lookupWalletProfile(wallet);
        return jsonResponse(profile);
      }

      if (segments.length === 2 && segments[1] === 'detail') {
        const decoded = safeDecodeSegment(segments[0] ?? '');
        const wallet = decoded ? parseSolanaAddress(decoded) : null;
        if (!wallet) {
          return jsonResponse({ error: 'Invalid Solana wallet address' }, 400);
        }
        const detail = await service.lookupWalletDetail(wallet);
        return jsonResponse(detail);
      }

      return jsonResponse({ error: 'Not found' }, 404);
    }

    if (req.method === 'GET' && pathname.startsWith('/api/token/')) {
      const rest = pathname.slice('/api/token/'.length);
      const segments = rest.split('/').filter(Boolean);

      if (segments.length === 2 && segments[1] === 'traders') {
        const decoded = safeDecodeSegment(segments[0] ?? '');
        const tokenAddress = decoded ? parseSolanaAddress(decoded) : null;
        if (!tokenAddress) {
          return jsonResponse({ error: 'Invalid Solana token address' }, 400);
        }
        const spotlight = await service.lookupTokenSpotlight(tokenAddress);
        return jsonResponse(spotlight);
      }

      return jsonResponse({ error: 'Not found' }, 404);
    }

    if (pathname.startsWith('/api/')) {
      return jsonResponse({ error: 'Not found' }, 404);
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      return serveStatic(pathname);
    }

    return new Response('Method not allowed', { status: 405 });
  }

  function start(portOverride?: number): Server<undefined> {
    if (runningServer) {
      return runningServer;
    }
    const listenPort = portOverride ?? port;
    runningServer = Bun.serve({
      port: listenPort,
      idleTimeout: 30,
      fetch: (req) => handleRequest(req),
    });

    if (enableRefreshTimer && seedIntervalMs > 0) {
      refreshTimer = setInterval(() => {
        void service.refreshSeed();
      }, seedIntervalMs);
      refreshTimer.unref?.();
    }

    return runningServer;
  }

  function stop(): void {
    if (refreshTimer) {
      clearInterval(refreshTimer);
      refreshTimer = null;
    }
    if (runningServer) {
      runningServer.stop(true);
      runningServer = null;
    }
  }

  return {
    service,
    start,
    stop,
    handleRequest,
  };
}

if (import.meta.main) {
  const app = createApp();
  const server = app.start();
  const stats = app.service.getStats();
  console.log(
    `blepblep server listening on http://127.0.0.1:${server.port} (mode=${stats.mode})`,
  );
}
