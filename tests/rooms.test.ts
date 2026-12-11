import { describe, expect, test } from 'bun:test';
import {
  critterStyleForWallet,
  floorForRealizedPnl,
  parseSolanaAddress,
  shortAddress,
  type FloorId,
  type FloorsResponse,
  type ServerWsMessage,
  type SolanaAddress,
  type WalletProfile,
} from '../src/shared/domain.ts';
import type { FetchLike } from '../src/server/coingecko.ts';
import { createApp } from '../src/server/index.ts';
import { ACTION_RATE_LIMIT_MS, RoomManager } from '../src/server/rooms.ts';

function makeWallet(raw: string): SolanaAddress {
  const parsed = parseSolanaAddress(raw);
  if (!parsed) {
    throw new Error(`Invalid test wallet: ${raw}`);
  }
  return parsed;
}

function makeProfile(rawWallet: string, realizedPnlUsd: number): WalletProfile {
  const wallet = makeWallet(rawWallet);
  const earnedFloor = floorForRealizedPnl(realizedPnlUsd);
  const style = critterStyleForWallet(wallet, realizedPnlUsd, earnedFloor);
  return {
    wallet,
    displayName: shortAddress(wallet),
    earnedFloor,
    realizedPnlUsd,
    unrealizedPnlUsd: 0,
    totalTokensTraded: 2,
    winRatePct: 100,
    totalBuys: 4,
    totalSells: 4,
    archetype: 'Diamond Hands',
    topToken: {
      address: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
      symbol: 'WIF',
      name: 'dogwifhat',
      realizedPnlUsd,
      unrealizedPnlUsd: null,
      totalBuyUsd: 2_000,
      totalSellUsd: Math.max(0, 2_000 + realizedPnlUsd),
      avgBuyPriceUsd: 1.0,
      avgSellPriceUsd: 2.0,
      buys: 4,
      sells: 4,
    },
    worstToken: null,
    species: style.species,
    accentColor: style.accentColor,
    mood: style.mood,
    seed: style.seed,
    explorerUrl: `https://solscan.io/account/${wallet}`,
    cachedAt: 1_750_000_000_000,
    source: 'live-coingecko',
    isSample: false,
  };
}

const WALLET_F3 = 'HN7cABqLq46Es1jh92dQQisAq662SmxELLLsHHe4YWrH';
const WALLET_F2 = 'vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg';
const WALLET_F5 = 'u6PJ8DtQuPFnfmwHbGFULQ4u4EgjDiyYKjVEsynXq2w';

describe('RoomManager floor presence, movement, and hop rate limits', () => {
  test('join places player on viewing floor, returns room_state without chat, and updates online counts', () => {
    const rooms = new RoomManager();
    const f3Profile = makeProfile(WALLET_F3, 4_500);

    const joined = rooms.join('sess-1', f3Profile, '  TrenchCat  ', 5);
    expect(joined.self?.type).toBe('room_state');
    if (joined.self?.type === 'room_state') {
      expect(joined.self.floorId).toBe(5);
      expect(joined.self.players.length).toBe(1);
      expect(joined.self.players[0]?.handle).toBe('TrenchCat');
      expect(joined.self.players[0]?.earnedFloor).toBe(3);
      expect(joined.self.onlineCounts).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 1 });
      expect('recentChat' in joined.self).toBe(false);
    }
    expect(joined.broadcasts.length).toBe(1);
    expect(joined.broadcasts[0]?.floorId).toBe(5);
    expect(joined.broadcasts[0]?.message.type).toBe('player_joined');
    expect(rooms.getOnlineCounts()).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 1 });
  });

  test('switchFloor emits player_left on old floor, player_joined on new floor, and room_state to self', () => {
    const rooms = new RoomManager();
    const f3Profile = makeProfile(WALLET_F3, 4_500);

    rooms.join('sess-1', f3Profile, 'Trader', 5);

    const switched = rooms.switchFloor('sess-1', 3);
    expect(switched.self?.type).toBe('room_state');
    if (switched.self?.type === 'room_state') {
      expect(switched.self.floorId).toBe(3);
      expect(switched.self.players[0]?.viewingFloor).toBe(3);
    }
    expect(switched.broadcasts.map((b) => ({ floor: b.floorId, type: b.message.type }))).toEqual([
      { floor: 5, type: 'player_left' },
      { floor: 3, type: 'player_joined' },
    ]);
    expect(rooms.getOnlineCounts()).toEqual({ 1: 0, 2: 0, 3: 1, 4: 0, 5: 0 });
  });

  test('enforces move clamping to [0.05, 0.95] and 150ms hop rate limiting', () => {
    let now = 50_000;
    const rooms = new RoomManager({ nowFn: () => now });
    const f5Profile = makeProfile(WALLET_F5, 250_000);

    rooms.join('sess-1', f5Profile, 'Whale', 5);

    const moveLow = rooms.move('sess-1', 0.0, -1);
    expect(moveLow.broadcasts[0]?.message).toEqual({
      type: 'player_moved',
      sessionId: 'sess-1',
      x: 0.05,
      facing: -1,
    });
    const moveHigh = rooms.move('sess-1', 1.0, 1);
    expect(moveHigh.broadcasts[0]?.message).toEqual({
      type: 'player_moved',
      sessionId: 'sess-1',
      x: 0.95,
      facing: 1,
    });

    const hop1 = rooms.action('sess-1', 'hop');
    expect(hop1.broadcasts[0]?.message).toEqual({
      type: 'player_action',
      sessionId: 'sess-1',
      action: 'hop',
    });

    now += ACTION_RATE_LIMIT_MS - 10;
    const hopLimited = rooms.action('sess-1', 'hop');
    expect(hopLimited.self?.type).toBe('error');
    if (hopLimited.self?.type === 'error') {
      expect(hopLimited.self.code).toBe('RATE_LIMITED');
    }

    now += 10;
    const hop2 = rooms.action('sess-1', 'hop');
    expect(hop2.broadcasts[0]?.message).toEqual({
      type: 'player_action',
      sessionId: 'sess-1',
      action: 'hop',
    });
  });

  test('leave removes session and broadcasts player_left', () => {
    const rooms = new RoomManager();
    rooms.join('sess-1', makeProfile(WALLET_F2, 120), 'Fresh', 2);
    expect(rooms.getOnlineCounts()[2]).toBe(1);

    const left = rooms.leave('sess-1');
    expect(left.broadcasts.length).toBe(1);
    expect(left.broadcasts[0]?.message).toEqual({
      type: 'player_left',
      sessionId: 'sess-1',
      floorId: 2,
      onlineCounts: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
    });
    expect(rooms.getPlayer('sess-1')).toBeNull();
    expect(rooms.getOnlineCounts()[2]).toBe(0);
  });
});

function createWsReader(ws: WebSocket) {
  const queue: ServerWsMessage[] = [];
  const waiters: Array<(msg: ServerWsMessage) => void> = [];

  ws.addEventListener('message', (event) => {
    const parsed = JSON.parse(String(event.data)) as ServerWsMessage;
    const waiter = waiters.shift();
    if (waiter) {
      waiter(parsed);
    } else {
      queue.push(parsed);
    }
  });

  return {
    nextMessage(timeoutMs = 2_000): Promise<ServerWsMessage> {
      const queued = queue.shift();
      if (queued) {
        return Promise.resolve(queued);
      }
      return new Promise<ServerWsMessage>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for WS message')), timeoutMs);
        waiters.push((msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
      });
    },
  };
}

describe('HTTP API and WebSocket server integration', () => {
  test('supports join, switch_floor, move, and hop while rejecting chat and nod over WS', async () => {
    const mockFetch: FetchLike = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes(`/wallets/${WALLET_F2}/pnl`)) {
        return new Response(
          JSON.stringify({
            data: {
              attributes: {
                total_realized_pnl_usd: '250.00',
                total_unrealized_pnl_usd: '10.00',
                total_tokens: 1,
                token_stats: [],
              },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ error: 'not found' }), { status: 404 });
    };

    const app = createApp({
      port: 0,
      apiKey: 'cg-test-key',
      fetchFn: mockFetch,
      enableRefreshTimer: false,
    });
    const server = app.start(0);
    const baseUrl = `http://127.0.0.1:${server.port}`;

    try {
      const healthRes = await fetch(`${baseUrl}/api/health`);
      expect(healthRes.status).toBe(200);
      const health = (await healthRes.json()) as { ok: boolean; mode: string; creditsSpent: number };
      expect(health.ok).toBe(true);
      expect(health.mode).toBe('live');

      const floorsRes = await fetch(`${baseUrl}/api/floors`);
      expect(floorsRes.status).toBe(200);
      const floors = (await floorsRes.json()) as FloorsResponse;
      expect(floors.floorStats[1].totalTraders).toBe(5);

      const badWalletRes = await fetch(`${baseUrl}/api/wallet/not-a-solana-address`);
      expect(badWalletRes.status).toBe(400);

      const goodWalletRes = await fetch(`${baseUrl}/api/wallet/${WALLET_F2}`);
      expect(goodWalletRes.status).toBe(200);
      const walletProfile = (await goodWalletRes.json()) as { earnedFloor: FloorId };
      expect(walletProfile.earnedFloor).toBe(2);

      const ws1 = new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
      const ws2 = new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
      const r1 = createWsReader(ws1);
      const r2 = createWsReader(ws2);

      await Promise.all([
        new Promise<void>((resolve) => ws1.addEventListener('open', () => resolve())),
        new Promise<void>((resolve) => ws2.addEventListener('open', () => resolve())),
      ]);

      ws1.send(JSON.stringify({ type: 'join', wallet: WALLET_F2, handle: 'LobbyGuest', viewingFloor: 5 }));
      const state1 = await r1.nextMessage();
      expect(state1.type).toBe('room_state');
      if (state1.type === 'room_state') {
        expect(state1.players[0]?.earnedFloor).toBe(2);
      }

      ws1.send(JSON.stringify({ type: 'chat', text: 'removed chat' }));
      const chatRejected = await r1.nextMessage();
      expect(chatRejected.type).toBe('error');
      if (chatRejected.type === 'error') {
        expect(chatRejected.code).toBe('INVALID_MESSAGE');
      }

      ws1.send(JSON.stringify({ type: 'action', action: 'nod' }));
      const nodRejected = await r1.nextMessage();
      expect(nodRejected.type).toBe('error');
      if (nodRejected.type === 'error') {
        expect(nodRejected.code).toBe('INVALID_MESSAGE');
      }

      ws2.send(JSON.stringify({ type: 'join', wallet: WALLET_F2, handle: 'LobbyHost', viewingFloor: 2 }));
      await r2.nextMessage();

      ws1.send(JSON.stringify({ type: 'switch_floor', viewingFloor: 2 }));
      const switchedState = await r1.nextMessage();
      expect(switchedState.type).toBe('room_state');
      const ws2SawJoin = await r2.nextMessage();
      expect(ws2SawJoin.type).toBe('player_joined');

      ws1.send(JSON.stringify({ type: 'move', x: 0.42, facing: -1 }));
      const [m1, m2] = await Promise.all([r1.nextMessage(), r2.nextMessage()]);
      expect(m1.type).toBe('player_moved');
      expect(m2.type).toBe('player_moved');
      if (m2.type === 'player_moved') {
        expect(m2.x).toBe(0.42);
        expect(m2.facing).toBe(-1);
      }

      ws1.send(JSON.stringify({ type: 'action', action: 'hop' }));
      const [h1, h2] = await Promise.all([r1.nextMessage(), r2.nextMessage()]);
      expect(h1.type).toBe('player_action');
      expect(h2.type).toBe('player_action');
      if (h2.type === 'player_action') {
        expect(h2.action).toBe('hop');
      }

      ws1.close();
      const ws2SawLeft = await r2.nextMessage();
      expect(ws2SawLeft.type).toBe('player_left');

      ws2.close();
    } finally {
      app.stop();
    }
  });
});
