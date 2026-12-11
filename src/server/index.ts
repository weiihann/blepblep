import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { Server, ServerWebSocket } from 'bun';
import {
  clientWsMessageSchema,
  parseSolanaAddress,
  type FloorId,
  type ServerWsMessage,
} from '../shared/domain.ts';
import {
  SEED_REFRESH_INTERVAL_MS,
  createCoinGeckoService,
  type CoinGeckoService,
  type FetchLike,
} from './coingecko.ts';
import { RoomManager, type RoomActionResult } from './rooms.ts';

interface WsData {
  readonly sessionId: string;
  floorId: FloorId | null;
  closed: boolean;
  joinSeq: number;
}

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
  readonly rooms: RoomManager;
  start(portOverride?: number): Server<WsData>;
  stop(): void;
  handleRequest(req: Request, server?: Server<WsData>): Promise<Response | undefined>;
}

const DEFAULT_PORT = 8788;
const DEFAULT_MAX_CREDITS = 5_000;

function floorTopic(floorId: FloorId): string {
  return `floor:${floorId}`;
}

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

function sendWsMessage(ws: ServerWebSocket<WsData>, message: ServerWsMessage): void {
  if (ws.data.closed) {
    return;
  }
  try {
    ws.send(JSON.stringify(message));
  } catch {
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
  const rooms = new RoomManager({ nowFn: options.nowFn });

  let runningServer: Server<WsData> | null = null;
  let refreshTimer: ReturnType<typeof setInterval> | null = null;

  function applyResult(ws: ServerWebSocket<WsData>, result: RoomActionResult): void {
    if (result.floorTransition) {
      const { from, to } = result.floorTransition;
      if (from !== null && from !== to) {
        ws.unsubscribe(floorTopic(from));
      }
      if (to !== null && from !== to && !ws.data.closed) {
        ws.subscribe(floorTopic(to));
      }
      ws.data.floorId = to;
    }

    for (const broadcast of result.broadcasts) {
      const payload = JSON.stringify(broadcast.message);
      const topic = floorTopic(broadcast.floorId);
      if (broadcast.excludeSessionId === ws.data.sessionId && !ws.data.closed) {
        ws.publish(topic, payload);
      } else if (runningServer) {
        runningServer.publish(topic, payload);
      }
    }

    if (result.self && !ws.data.closed) {
      sendWsMessage(ws, result.self);
    }
  }

  async function serveStatic(pathname: string): Promise<Response> {
    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(pathname);
    } catch {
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

  async function handleRequest(
    req: Request,
    server?: Server<WsData>,
  ): Promise<Response | undefined> {
    const url = new URL(req.url);
    const { pathname } = url;

    if (pathname === '/ws') {
      if (!server) {
        return jsonResponse({ error: 'WebSocket server unavailable' }, 503);
      }
      const upgraded = server.upgrade(req, {
        data: {
          sessionId: crypto.randomUUID(),
          floorId: null,
          closed: false,
          joinSeq: 0,
        },
      });
      if (upgraded) {
        return undefined;
      }
      return jsonResponse({ error: 'WebSocket upgrade failed' }, 400);
    }

    if (req.method === 'GET' && pathname === '/api/health') {
      const stats = service.getStats();
      return jsonResponse({
        ok: true,
        mode: stats.mode,
        creditsSpent: stats.creditsSpent,
        cachedProfiles: stats.cachedProfiles,
        cachedDetails: stats.cachedDetails,
        onlineCounts: rooms.getOnlineCounts(),
        seededAt: stats.seededAt,
      });
    }

    if (req.method === 'GET' && pathname === '/api/floors') {
      const snapshot = await service.getFloorsSnapshot(rooms.getOnlineCounts());
      return jsonResponse(snapshot);
    }

    if (req.method === 'GET' && pathname.startsWith('/api/wallet/')) {
      const rest = pathname.slice('/api/wallet/'.length);
      const segments = rest.split('/').filter(Boolean);

      if (segments.length === 1) {
        const rawAddress = decodeURIComponent(segments[0] ?? '');
        const wallet = parseSolanaAddress(rawAddress);
        if (!wallet) {
          return jsonResponse({ error: 'Invalid Solana wallet address' }, 400);
        }
        const profile = await service.lookupWalletProfile(wallet);
        return jsonResponse(profile);
      }

      if (segments.length === 2 && segments[1] === 'detail') {
        const rawAddress = decodeURIComponent(segments[0] ?? '');
        const wallet = parseSolanaAddress(rawAddress);
        if (!wallet) {
          return jsonResponse({ error: 'Invalid Solana wallet address' }, 400);
        }
        const detail = await service.lookupWalletDetail(wallet);
        return jsonResponse(detail);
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

  async function handleWsMessage(
    ws: ServerWebSocket<WsData>,
    rawMessage: string | Buffer,
  ): Promise<void> {
    let rawJson: unknown;
    try {
      const text = typeof rawMessage === 'string' ? rawMessage : rawMessage.toString('utf8');
      rawJson = JSON.parse(text);
    } catch {
      sendWsMessage(ws, {
        type: 'error',
        code: 'INVALID_MESSAGE',
        message: 'Message must be valid JSON.',
      });
      return;
    }

    const parsed = clientWsMessageSchema.safeParse(rawJson);
    if (!parsed.success) {
      sendWsMessage(ws, {
        type: 'error',
        code: 'INVALID_MESSAGE',
        message: 'Invalid WebSocket message payload.',
      });
      return;
    }

    const msg = parsed.data;
    switch (msg.type) {
      case 'join': {
        const wallet = parseSolanaAddress(msg.wallet);
        if (!wallet) {
          sendWsMessage(ws, {
            type: 'error',
            code: 'INVALID_WALLET',
            message: 'Invalid Solana wallet address.',
          });
          return;
        }
        ws.data.joinSeq += 1;
        const seq = ws.data.joinSeq;
        const profile = await service.lookupWalletProfile(wallet);
        if (ws.data.closed || ws.data.joinSeq !== seq) {
          return;
        }
        const result = rooms.join(ws.data.sessionId, profile, msg.handle, msg.viewingFloor);
        applyResult(ws, result);
        return;
      }
      case 'switch_floor': {
        const result = rooms.switchFloor(ws.data.sessionId, msg.viewingFloor);
        applyResult(ws, result);
        return;
      }
      case 'move': {
        const result = rooms.move(ws.data.sessionId, msg.x, msg.facing);
        applyResult(ws, result);
        return;
      }
      case 'action': {
        const result = rooms.action(ws.data.sessionId, msg.action);
        applyResult(ws, result);
        return;
      }
      case 'chat': {
        const result = rooms.chat(ws.data.sessionId, msg.text);
        applyResult(ws, result);
        return;
      }
    }
  }

  function start(portOverride?: number): Server<WsData> {
    if (runningServer) {
      return runningServer;
    }
    const listenPort = portOverride ?? port;
    runningServer = Bun.serve<WsData>({
      port: listenPort,
      fetch: (req, server) => handleRequest(req, server),
      websocket: {
        message(ws, message) {
          void handleWsMessage(ws, message);
        },
        close(ws) {
          ws.data.closed = true;
          if (ws.data.floorId !== null) {
            ws.unsubscribe(floorTopic(ws.data.floorId));
          }
          const result = rooms.leave(ws.data.sessionId);
          applyResult(ws, result);
        },
      },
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
    rooms,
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
