import {
  FLOOR_IDS,
  FLOORS,
  MAX_CHAT_LENGTH,
  MAX_HANDLE_LENGTH,
  canChatOnFloor,
  sanitizeText,
  type ChatMessage,
  type FloorId,
  type OnlinePlayer,
  type ServerWsMessage,
  type WalletProfile,
} from '../shared/domain.ts';

export const MAX_CHAT_HISTORY = 30;
export const ACTION_RATE_LIMIT_MS = 150;
export const CHAT_RATE_LIMIT_MS = 800;
export const MIN_PLAYER_X = 0.05;
export const MAX_PLAYER_X = 0.95;

export interface FloorBroadcast {
  readonly floorId: FloorId;
  readonly message: ServerWsMessage;
  readonly excludeSessionId?: string;
}

export interface FloorTransition {
  readonly from: FloorId | null;
  readonly to: FloorId | null;
}

export interface RoomActionResult {
  readonly self?: ServerWsMessage;
  readonly broadcasts: readonly FloorBroadcast[];
  readonly floorTransition?: FloorTransition;
}

export interface RoomManagerOptions {
  readonly nowFn?: () => number;
  readonly idFn?: () => string;
}

function clampPlayerX(x: number): number {
  if (!Number.isFinite(x)) {
    return 0.5;
  }
  return Math.min(MAX_PLAYER_X, Math.max(MIN_PLAYER_X, x));
}

function initialPositionForSeed(seed: number): { x: number; facing: 1 | -1 } {
  const normalized = (seed % 701) / 1000;
  const x = clampPlayerX(0.15 + normalized);
  const facing: 1 | -1 = seed % 2 === 0 ? 1 : -1;
  return { x, facing };
}

export class RoomManager {
  private readonly nowFn: () => number;
  private readonly idFn: () => string;
  private readonly sessions = new Map<string, OnlinePlayer>();
  private readonly chatByFloor: Record<FloorId, ChatMessage[]> = {
    1: [],
    2: [],
    3: [],
    4: [],
    5: [],
  };
  private messageCounter = 0;

  constructor(options: RoomManagerOptions = {}) {
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.idFn =
      options.idFn ??
      (() => {
        this.messageCounter += 1;
        return `msg_${this.nowFn()}_${this.messageCounter}`;
      });
  }

  getOnlineCounts(): Record<FloorId, number> {
    const counts: Record<FloorId, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const player of this.sessions.values()) {
      counts[player.viewingFloor] += 1;
    }
    return counts;
  }

  getPlayersOnFloor(floorId: FloorId): OnlinePlayer[] {
    const players: OnlinePlayer[] = [];
    for (const player of this.sessions.values()) {
      if (player.viewingFloor === floorId) {
        players.push(player);
      }
    }
    return players;
  }

  getRecentChat(floorId: FloorId): readonly ChatMessage[] {
    return this.chatByFloor[floorId].slice();
  }

  getPlayer(sessionId: string): OnlinePlayer | null {
    return this.sessions.get(sessionId) ?? null;
  }

  join(
    sessionId: string,
    profile: WalletProfile,
    rawHandle: string | undefined,
    viewingFloor: FloorId,
  ): RoomActionResult {
    const existing = this.sessions.get(sessionId);
    const oldFloor = existing ? existing.viewingFloor : null;

    const sanitizedHandle = sanitizeText(rawHandle ?? '', MAX_HANDLE_LENGTH);
    const handle = sanitizedHandle || profile.displayName;
    const isSpectator = !canChatOnFloor(profile.earnedFloor, viewingFloor);
    const spawn = existing
      ? { x: existing.x, facing: existing.facing }
      : initialPositionForSeed(profile.seed);

    const player: OnlinePlayer = {
      sessionId,
      wallet: profile.wallet,
      handle,
      earnedFloor: profile.earnedFloor,
      viewingFloor,
      isSpectator,
      realizedPnlUsd: profile.realizedPnlUsd,
      topTokenSymbol: profile.topToken?.symbol ?? null,
      species: profile.species,
      accentColor: profile.accentColor,
      mood: profile.mood,
      seed: profile.seed,
      x: spawn.x,
      facing: spawn.facing,
      lastChat: null,
      lastChatAt: existing?.lastChatAt ?? 0,
      lastActionAt: existing?.lastActionAt ?? 0,
    };

    this.sessions.set(sessionId, player);
    const onlineCounts = this.getOnlineCounts();
    const broadcasts: FloorBroadcast[] = [];

    if (oldFloor !== null && oldFloor !== viewingFloor) {
      broadcasts.push({
        floorId: oldFloor,
        excludeSessionId: sessionId,
        message: {
          type: 'player_left',
          sessionId,
          floorId: oldFloor,
          onlineCounts,
        },
      });
    }

    broadcasts.push({
      floorId: viewingFloor,
      excludeSessionId: sessionId,
      message: {
        type: 'player_joined',
        player,
        onlineCounts,
      },
    });

    return {
      self: this.buildRoomState(sessionId, viewingFloor, onlineCounts),
      broadcasts,
      floorTransition: { from: oldFloor, to: viewingFloor },
    };
  }

  switchFloor(sessionId: string, newFloor: FloorId): RoomActionResult {
    const existing = this.sessions.get(sessionId);
    if (!existing) {
      return {
        self: {
          type: 'error',
          code: 'NOT_JOINED',
          message: 'Join a floor with a wallet before switching floors.',
        },
        broadcasts: [],
      };
    }

    const oldFloor = existing.viewingFloor;
    if (oldFloor === newFloor) {
      return {
        self: this.buildRoomState(sessionId, newFloor, this.getOnlineCounts()),
        broadcasts: [],
        floorTransition: { from: oldFloor, to: newFloor },
      };
    }

    const updated: OnlinePlayer = {
      ...existing,
      viewingFloor: newFloor,
      isSpectator: !canChatOnFloor(existing.earnedFloor, newFloor),
      lastChat: null,
    };
    this.sessions.set(sessionId, updated);

    const onlineCounts = this.getOnlineCounts();
    const broadcasts: FloorBroadcast[] = [
      {
        floorId: oldFloor,
        excludeSessionId: sessionId,
        message: {
          type: 'player_left',
          sessionId,
          floorId: oldFloor,
          onlineCounts,
        },
      },
      {
        floorId: newFloor,
        excludeSessionId: sessionId,
        message: {
          type: 'player_joined',
          player: updated,
          onlineCounts,
        },
      },
    ];

    return {
      self: this.buildRoomState(sessionId, newFloor, onlineCounts),
      broadcasts,
      floorTransition: { from: oldFloor, to: newFloor },
    };
  }

  move(sessionId: string, x: number, facing: 1 | -1): RoomActionResult {
    const existing = this.sessions.get(sessionId);
    if (!existing) {
      return {
        self: {
          type: 'error',
          code: 'NOT_JOINED',
          message: 'Join a floor before moving.',
        },
        broadcasts: [],
      };
    }

    const clampedX = clampPlayerX(x);
    const updated: OnlinePlayer = {
      ...existing,
      x: clampedX,
      facing,
    };
    this.sessions.set(sessionId, updated);

    return {
      broadcasts: [
        {
          floorId: updated.viewingFloor,
          message: {
            type: 'player_moved',
            sessionId,
            x: clampedX,
            facing,
          },
        },
      ],
    };
  }

  action(sessionId: string, action: 'hop' | 'nod'): RoomActionResult {
    const existing = this.sessions.get(sessionId);
    if (!existing) {
      return {
        self: {
          type: 'error',
          code: 'NOT_JOINED',
          message: 'Join a floor before performing actions.',
        },
        broadcasts: [],
      };
    }

    const now = this.nowFn();
    if (existing.lastActionAt > 0 && now - existing.lastActionAt < ACTION_RATE_LIMIT_MS) {
      return {
        self: {
          type: 'error',
          code: 'RATE_LIMITED',
          message: 'Slow down a little between hops and nods.',
        },
        broadcasts: [],
      };
    }

    const updated: OnlinePlayer = {
      ...existing,
      lastActionAt: now,
    };
    this.sessions.set(sessionId, updated);

    return {
      broadcasts: [
        {
          floorId: updated.viewingFloor,
          message: {
            type: 'player_action',
            sessionId,
            action,
          },
        },
      ],
    };
  }

  chat(sessionId: string, rawText: string): RoomActionResult {
    const existing = this.sessions.get(sessionId);
    if (!existing) {
      return {
        self: {
          type: 'error',
          code: 'NOT_JOINED',
          message: 'Join a floor before chatting.',
        },
        broadcasts: [],
      };
    }

    if (!canChatOnFloor(existing.earnedFloor, existing.viewingFloor)) {
      const targetFloor = FLOORS[existing.viewingFloor];
      const earnedFloor = FLOORS[existing.earnedFloor];
      return {
        self: {
          type: 'error',
          code: 'CHAT_LOCKED',
          message: `Spectator mode on ${targetFloor.code} ${targetFloor.name}. Chat unlocks up to ${earnedFloor.code} ${earnedFloor.name}.`,
        },
        broadcasts: [],
      };
    }

    const now = this.nowFn();
    if (existing.lastChatAt > 0 && now - existing.lastChatAt < CHAT_RATE_LIMIT_MS) {
      return {
        self: {
          type: 'error',
          code: 'RATE_LIMITED',
          message: 'Please wait a moment before sending another message.',
        },
        broadcasts: [],
      };
    }

    const text = sanitizeText(rawText, MAX_CHAT_LENGTH);
    if (text.length === 0) {
      return {
        self: {
          type: 'error',
          code: 'INVALID_MESSAGE',
          message: 'Chat message cannot be empty.',
        },
        broadcasts: [],
      };
    }

    const message: ChatMessage = {
      id: this.idFn(),
      floorId: existing.viewingFloor,
      sessionId,
      wallet: existing.wallet,
      handle: existing.handle,
      earnedFloor: existing.earnedFloor,
      text,
      sentAt: now,
    };

    const history = this.chatByFloor[existing.viewingFloor];
    history.push(message);
    if (history.length > MAX_CHAT_HISTORY) {
      history.splice(0, history.length - MAX_CHAT_HISTORY);
    }

    const updated: OnlinePlayer = {
      ...existing,
      lastChat: text,
      lastChatAt: now,
    };
    this.sessions.set(sessionId, updated);

    return {
      broadcasts: [
        {
          floorId: existing.viewingFloor,
          message: {
            type: 'chat',
            message,
          },
        },
      ],
    };
  }

  leave(sessionId: string): RoomActionResult {
    const existing = this.sessions.get(sessionId);
    if (!existing) {
      return { broadcasts: [] };
    }

    this.sessions.delete(sessionId);
    const onlineCounts = this.getOnlineCounts();
    return {
      broadcasts: [
        {
          floorId: existing.viewingFloor,
          excludeSessionId: sessionId,
          message: {
            type: 'player_left',
            sessionId,
            floorId: existing.viewingFloor,
            onlineCounts,
          },
        },
      ],
      floorTransition: { from: existing.viewingFloor, to: null },
    };
  }

  clearAll(): void {
    this.sessions.clear();
    for (const floorId of FLOOR_IDS) {
      this.chatByFloor[floorId].length = 0;
    }
  }

  private buildRoomState(
    sessionId: string,
    floorId: FloorId,
    onlineCounts: Readonly<Record<FloorId, number>>,
  ): ServerWsMessage {
    return {
      type: 'room_state',
      selfSessionId: sessionId,
      floorId,
      players: this.getPlayersOnFloor(floorId),
      recentChat: this.getRecentChat(floorId),
      onlineCounts,
    };
  }
}
