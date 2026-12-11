import type {
  ClientWsMessage,
  FloorsResponse,
  ServerWsMessage,
  WalletDetail,
  WalletProfile,
} from '../shared/domain.ts';

export type ConnectionStatus = 'connecting' | 'connected' | 'offline';

export interface TowerSocketCallbacks {
  readonly onStatus: (status: ConnectionStatus) => void;
  readonly onMessage: (msg: ServerWsMessage) => void;
}

const MIN_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 8_000;

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (body && typeof body === 'object') {
      const record = body as Record<string, unknown>;
      if (typeof record.error === 'string' && record.error.trim().length > 0) {
        return record.error;
      }
      if (typeof record.message === 'string' && record.message.trim().length > 0) {
        return record.message;
      }
    }
  } catch {
  }
  return response.statusText || `Request failed (${response.status})`;
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: {
      Accept: 'application/json',
    },
  });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }
  return (await response.json()) as T;
}

export async function fetchFloors(): Promise<FloorsResponse> {
  return fetchJson<FloorsResponse>('/api/floors');
}

export async function fetchWalletProfile(wallet: string): Promise<WalletProfile> {
  const encoded = encodeURIComponent(wallet.trim());
  return fetchJson<WalletProfile>(`/api/wallet/${encoded}`);
}

export async function fetchWalletDetail(wallet: string): Promise<WalletDetail> {
  const encoded = encodeURIComponent(wallet.trim());
  return fetchJson<WalletDetail>(`/api/wallet/${encoded}/detail`);
}

function buildSocketUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

function isServerWsMessage(value: unknown): value is ServerWsMessage {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const type = (value as { type?: unknown }).type;
  return (
    type === 'room_state' ||
    type === 'player_joined' ||
    type === 'player_left' ||
    type === 'player_moved' ||
    type === 'player_action' ||
    type === 'chat' ||
    type === 'error'
  );
}

type JoinMessage = Extract<ClientWsMessage, { type: 'join' }>;

export class TowerSocketClient {
  private readonly callbacks: TowerSocketCallbacks;
  private socket: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private manualDisconnect = false;
  private lastJoinMessage: JoinMessage | null = null;

  constructor(callbacks: TowerSocketCallbacks) {
    this.callbacks = callbacks;
  }

  connect(): void {
    this.manualDisconnect = false;
    if (
      this.socket &&
      (this.socket.readyState === WebSocket.OPEN ||
        this.socket.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    this.clearReconnectTimer();
    this.openSocket();
  }

  send(msg: ClientWsMessage): void {
    if (msg.type === 'join') {
      this.lastJoinMessage = { ...msg };
    } else if (msg.type === 'switch_floor' && this.lastJoinMessage) {
      this.lastJoinMessage = {
        ...this.lastJoinMessage,
        viewingFloor: msg.viewingFloor,
      };
    }

    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(msg));
    }
  }

  disconnect(): void {
    this.manualDisconnect = true;
    this.clearReconnectTimer();
    this.reconnectAttempt = 0;

    if (this.socket) {
      const closing = this.socket;
      this.socket = null;
      closing.onopen = null;
      closing.onmessage = null;
      closing.onerror = null;
      closing.onclose = null;
      if (
        closing.readyState === WebSocket.OPEN ||
        closing.readyState === WebSocket.CONNECTING
      ) {
        closing.close();
      }
    }

    this.callbacks.onStatus('offline');
  }

  private openSocket(): void {
    this.callbacks.onStatus('connecting');

    let ws: WebSocket;
    try {
      ws = new WebSocket(buildSocketUrl());
    } catch {
      this.callbacks.onStatus('offline');
      this.scheduleReconnect();
      return;
    }

    this.socket = ws;

    ws.onopen = () => {
      if (this.socket !== ws) {
        return;
      }
      this.reconnectAttempt = 0;
      this.callbacks.onStatus('connected');
      if (this.lastJoinMessage) {
        ws.send(JSON.stringify(this.lastJoinMessage));
      }
    };

    ws.onmessage = (event: MessageEvent) => {
      if (this.socket !== ws || typeof event.data !== 'string') {
        return;
      }
      try {
        const parsed: unknown = JSON.parse(event.data);
        if (isServerWsMessage(parsed)) {
          this.callbacks.onMessage(parsed);
        }
      } catch {
      }
    };

    ws.onclose = () => {
      if (this.socket !== ws) {
        return;
      }
      this.socket = null;
      this.callbacks.onStatus('offline');
      if (!this.manualDisconnect) {
        this.scheduleReconnect();
      }
    };
  }

  private scheduleReconnect(): void {
    if (this.manualDisconnect || this.reconnectTimer !== null) {
      return;
    }
    const delayMs = Math.min(MAX_BACKOFF_MS, MIN_BACKOFF_MS * 2 ** this.reconnectAttempt);
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.manualDisconnect) {
        this.openSocket();
      }
    }, delayMs);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}
