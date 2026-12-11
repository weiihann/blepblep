import {
  FLOORS,
  FLOOR_IDS,
  type CritterMood,
  type FloorId,
  type NpcTrader,
  type OnlinePlayer,
} from '../../shared/domain.ts';
import {
  drawCritter,
  drawSpeechBubble,
  type CritterRole,
} from './critters.ts';
import {
  MONO_FONT,
  createPaperPattern,
  drawCircuitRail,
  drawDitherRect,
  drawInkPath,
  drawInkRoundedRect,
  drawPastelCloud,
  drawStenciledTag,
  drawStippledSunburst,
  drawSwayingReed,
  drawWaxSeal,
  getBoilFrame,
  hashSeed,
  mulberry32,
  type BoilFrame,
  type Point,
} from './ink.ts';
import {
  contrastInkFor,
  getFloorTheme,
  hexToRgba,
  type ThemePalette,
} from './themes.ts';

export type StageInspectTarget =
  | { readonly kind: 'npc'; readonly npc: NpcTrader }
  | { readonly kind: 'player'; readonly player: OnlinePlayer; readonly isSelf: boolean };

export interface StageCallbacks {
  readonly onHover: (
    target: StageInspectTarget | null,
    clientX: number,
    clientY: number,
  ) => void;
  readonly onSelect: (target: StageInspectTarget) => void;
  readonly onLocalMove: (x: number, facing: 1 | -1) => void;
  readonly onLocalAction: (action: 'hop' | 'nod') => void;
  readonly onReedPluck?: (index: number) => void;
}

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface HitRegion {
  readonly key: string;
  readonly rect: Rect;
  readonly target: StageInspectTarget;
}

interface CloudProp {
  x: number;
  readonly yRatio: number;
  readonly width: number;
  readonly height: number;
  readonly speed: number;
  readonly alpha: number;
}

interface RainStreak {
  x: number;
  y: number;
  readonly length: number;
  readonly speed: number;
  readonly alpha: number;
}

interface GoldMote {
  x: number;
  y: number;
  readonly speedY: number;
  readonly swayAmp: number;
  readonly phase: number;
  readonly radius: number;
  readonly alpha: number;
}

interface FloatingLantern {
  readonly normX: number;
  readonly yRatio: number;
  readonly bobAmp: number;
  readonly phase: number;
  readonly scale: number;
  readonly tintIndex: number;
}

interface ReedProp {
  readonly index: number;
  readonly side: 'left' | 'right';
  readonly offset: number;
  readonly height: number;
  readonly seed: number;
  bend: number;
  bendVel: number;
  pluckCooldown: number;
}

interface AvatarMotion {
  normX: number;
  targetNormX: number;
  facing: 1 | -1;
  laneOffset: number;
  walkPhase: number;
  flapPhase: number;
  hopHeight: number;
  hopVel: number;
  nodTimer: number;
  nodPhase: number;
  bellyLagX: number;
  bellyLagY: number;
  blinkTimer: number;
  blinkDuration: number;
  moodOverride: CritterMood | null;
  moodOverrideTimer: number;
}

interface NpcRuntime extends AvatarMotion {
  npc: NpcTrader;
  pauseTimer: number;
  wanderSpeed: number;
  speechTimer: number;
  speechDuration: number;
}

interface PlayerRuntime extends AvatarMotion {
  player: OnlinePlayer;
  chatText: string | null;
  chatTimer: number;
  lastSeenChatAt: number;
  dropHighlightTimer: number;
}

interface StageGeometry {
  readonly width: number;
  readonly height: number;
  readonly isCompact: boolean;
  readonly shaft: Rect;
  readonly deckY: number;
  readonly deckHeight: number;
  readonly walkMinX: number;
  readonly walkMaxX: number;
  readonly groundY: number;
  readonly plaque: Rect;
}

const CHAT_BUBBLE_DURATION_SEC = 6.0;
const NPC_SPEECH_DURATION_SEC = 5.6;
const FLOOR_TRANSITION_SEC = 0.56;
const LOCAL_MOVE_SPEED = 0.27;
const LOCAL_MOVE_THROTTLE_MS = 83;
const HOP_INITIAL_VEL = 235;
const HOP_GRAVITY = 780;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function easeOutCubic(t: number): number {
  const c = clamp(t, 0, 1);
  return 1 - (1 - c) * (1 - c) * (1 - c);
}

function pointInRect(x: number, y: number, rect: Rect): boolean {
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
}

function scaleForPnl(realizedPnlUsd: number, floorId: FloorId): number {
  if (!Number.isFinite(realizedPnlUsd) || floorId === 1 || realizedPnlUsd < 0) {
    return 0.88;
  }
  if (realizedPnlUsd < 1_000) {
    return 0.93;
  }
  if (realizedPnlUsd < 10_000) {
    return 0.98;
  }
  if (realizedPnlUsd < 100_000) {
    return 1.04;
  }
  const extra = Math.min(
    0.07,
    Math.log10(Math.max(100_000, realizedPnlUsd) / 100_000) * 0.04,
  );
  return Number((1.05 + extra).toFixed(3));
}

function roleForFloorAndSeed(floorId: FloorId, seed: number): CritterRole {
  if (floorId === 5) {
    return seed % 3 === 0 ? 'ptc' : 'trader';
  }
  if (floorId === 4) {
    return seed % 4 === 0 ? 'proposer' : 'trader';
  }
  if (floorId === 3) {
    return seed % 3 === 0 ? 'builder' : seed % 5 === 0 ? 'proposer' : 'trader';
  }
  if (floorId === 2) {
    return seed % 4 === 0 ? 'hauler' : 'trader';
  }
  return seed % 3 === 0 ? 'hauler' : 'trader';
}

function createMotion(normX: number, seed: number): AvatarMotion {
  const rng = mulberry32(hashSeed(seed));
  return {
    normX,
    targetNormX: normX,
    facing: rng() > 0.5 ? 1 : -1,
    laneOffset: (rng() - 0.5) * 26,
    walkPhase: rng() * Math.PI * 2,
    flapPhase: rng() * Math.PI * 2,
    hopHeight: 0,
    hopVel: 0,
    nodTimer: 0,
    nodPhase: 0,
    bellyLagX: 0,
    bellyLagY: 0,
    blinkTimer: 1.5 + rng() * 3.8,
    blinkDuration: 0,
    moodOverride: null,
    moodOverrideTimer: 0,
  };
}

function computeGeometry(width: number, height: number): StageGeometry {
  const isCompact = width < 680;
  const shaftW = isCompact ? 54 : 74;
  const shaftX = isCompact ? 12 : 22;
  const deckHeight = clamp(height * 0.31, 176, 248);
  const deckY = height - deckHeight;
  const shaftTop = isCompact ? 126 : 112;
  const shaftH = deckY + 24 - shaftTop;
  const chatClearance = isCompact ? 0 : 348;
  const walkMinX = Math.max(shaftX + shaftW + (isCompact ? 34 : 52), chatClearance);
  const walkMaxX = Math.max(walkMinX + 140, width - (isCompact ? 34 : 58));
  const groundY = deckY + deckHeight * 0.36;

  const plaqueW = isCompact
    ? Math.min(width - shaftX - shaftW - 28, 280)
    : Math.min(width - shaftX - shaftW - 140, 410);
  const plaqueH = isCompact ? 52 : 58;
  const plaqueX = isCompact
    ? shaftX + shaftW + 14
    : Math.max(shaftX + shaftW + 28, width - plaqueW - 26);
  const plaqueY = isCompact ? 148 : 114;

  return {
    width,
    height,
    isCompact,
    shaft: { x: shaftX, y: shaftTop, w: shaftW, h: shaftH },
    deckY,
    deckHeight,
    walkMinX,
    walkMaxX,
    groundY,
    plaque: { x: plaqueX, y: plaqueY, w: plaqueW, h: plaqueH },
  };
}

export class TowerStage {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly callbacks: StageCallbacks;

  private floorId: FloorId = 3;
  private theme: ThemePalette = getFloorTheme(3);

  private dpr = 1;
  private width = 960;
  private height = 540;
  private geo: StageGeometry = computeGeometry(960, 540);

  private elapsedSeconds = 0;
  private lastFrameMs = 0;
  private rafId: number | null = null;
  private running = false;
  private destroyed = false;

  private transitionDir: 'up' | 'down' | null = null;
  private transitionProgress = 1;
  private selfDropPending = false;

  private readonly npcsByFloor = new Map<FloorId, readonly NpcTrader[]>();
  private readonly npcRuntimes = new Map<string, NpcRuntime>();
  private readonly playerRuntimes = new Map<string, PlayerRuntime>();
  private lastPlayers: readonly OnlinePlayer[] = [];
  private selfSessionId: string | null = null;

  private localKeys: { left: boolean; right: boolean } = { left: false, right: false };
  private localWasMoving = false;
  private lastLocalMoveEmitMs = 0;
  private lastLocalMoveAtMs = 0;

  private npcSpeechCooldown = 1.1;
  private npcSpeechCursor = 0;

  private hitRegions: HitRegion[] = [];
  private hoveredKey: string | null = null;
  private hoveredTarget: StageInspectTarget | null = null;
  private pointerX = -1;
  private pointerY = -1;
  private pointerClientX = 0;
  private pointerClientY = 0;
  private pointerInside = false;

  private readonly clouds: CloudProp[] = [];
  private readonly rain: RainStreak[] = [];
  private readonly motes: GoldMote[] = [];
  private readonly lanterns: FloatingLantern[] = [];
  private readonly reeds: ReedProp[] = [];

  private readonly resizeObserver: ResizeObserver | null;

  public constructor(canvas: HTMLCanvasElement, callbacks: StageCallbacks) {
    this.canvas = canvas;
    const context = canvas.getContext('2d');
    if (context === null) {
      throw new Error('Unable to acquire 2D context for TowerStage canvas');
    }
    this.ctx = context;
    this.callbacks = callbacks;

    this.initAmbientProps();
    this.measureCanvas();

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.measureCanvas();
      });
      this.resizeObserver.observe(this.canvas);
    } else {
      this.resizeObserver = null;
    }

    this.canvas.addEventListener('pointermove', this.handlePointerMove);
    this.canvas.addEventListener('pointerleave', this.handlePointerLeave);
    this.canvas.addEventListener('click', this.handleClick);
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this.handleWindowResize);
    }
  }

  public setFloor(floorId: FloorId, transition: 'up' | 'down' | null = null): void {
    const changed = floorId !== this.floorId;
    this.floorId = floorId;
    this.theme = getFloorTheme(floorId);

    if (transition !== null) {
      this.transitionDir = transition;
      this.transitionProgress = 0;
    } else if (changed) {
      this.transitionDir = null;
      this.transitionProgress = 1;
    }

    if (changed) {
      this.rebuildNpcRuntimes(this.npcsByFloor.get(floorId) ?? []);
      this.reconcilePlayerRuntimes(this.lastPlayers, this.selfSessionId);
      this.npcSpeechCooldown = 0.85;
      this.clearHover();
    }
  }

  public setNpcs(floorId: FloorId, npcs: readonly NpcTrader[]): void {
    this.npcsByFloor.set(floorId, npcs);
    if (floorId === this.floorId) {
      this.rebuildNpcRuntimes(npcs);
    }
  }

  public setPlayers(
    players: readonly OnlinePlayer[],
    selfSessionId: string | null,
  ): void {
    this.lastPlayers = players;
    this.selfSessionId = selfSessionId;
    this.reconcilePlayerRuntimes(players, selfSessionId);
  }

  private reconcilePlayerRuntimes(
    players: readonly OnlinePlayer[],
    selfSessionId: string | null,
  ): void {
    const now = Date.now();
    const visibleIds = new Set<string>();

    for (const player of players) {
      if (player.viewingFloor !== this.floorId) {
        continue;
      }
      visibleIds.add(player.sessionId);
      const isSelf = selfSessionId !== null && player.sessionId === selfSessionId;
      const existing = this.playerRuntimes.get(player.sessionId);

      if (existing === undefined) {
        const clampedX = clamp(player.x, 0.04, 0.96);
        const motion = createMotion(clampedX, player.seed);
        motion.facing = player.facing;
        motion.laneOffset = isSelf ? 12 : (hashSeed(player.sessionId) % 21) - 10;

        const recentChat =
          player.lastChat !== null &&
          player.lastChat.length > 0 &&
          now - player.lastChatAt < CHAT_BUBBLE_DURATION_SEC * 1000
            ? player.lastChat
            : null;
        const remainingChat =
          recentChat !== null
            ? Math.max(0.5, CHAT_BUBBLE_DURATION_SEC - (now - player.lastChatAt) / 1000)
            : 0;

        const runtime: PlayerRuntime = {
          ...motion,
          player,
          chatText: recentChat,
          chatTimer: remainingChat,
          lastSeenChatAt: player.lastChatAt,
          dropHighlightTimer: isSelf && this.selfDropPending ? 1.15 : 0,
        };
        if (isSelf && this.selfDropPending) {
          this.applySelfDropBounce(runtime);
          this.selfDropPending = false;
        }
        this.playerRuntimes.set(player.sessionId, runtime);
      } else {
        existing.player = player;
        const clampedX = clamp(player.x, 0.04, 0.96);
        if (isSelf) {
          const recentlyMovedLocally =
            this.localKeys.left ||
            this.localKeys.right ||
            performance.now() - this.lastLocalMoveAtMs < 450;
          if (!recentlyMovedLocally && Math.abs(existing.normX - clampedX) > 0.08) {
            existing.targetNormX = clampedX;
          }
          if (this.selfDropPending) {
            this.applySelfDropBounce(existing);
            this.selfDropPending = false;
          }
        } else {
          existing.targetNormX = clampedX;
          existing.facing = player.facing;
        }

        if (
          player.lastChat !== null &&
          player.lastChat.length > 0 &&
          player.lastChatAt > existing.lastSeenChatAt &&
          now - player.lastChatAt < CHAT_BUBBLE_DURATION_SEC * 1000
        ) {
          existing.chatText = player.lastChat;
          existing.chatTimer = CHAT_BUBBLE_DURATION_SEC;
          existing.lastSeenChatAt = player.lastChatAt;
        }
      }
    }

    for (const id of [...this.playerRuntimes.keys()]) {
      if (!visibleIds.has(id)) {
        this.playerRuntimes.delete(id);
      }
    }
  }

  public triggerRemoteAction(sessionId: string, action: 'hop' | 'nod'): void {
    const runtime = this.playerRuntimes.get(sessionId);
    if (runtime === undefined) {
      return;
    }
    this.applyAction(runtime, action);
  }

  public pushChatBubble(sessionId: string, text: string): void {
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      return;
    }
    const runtime = this.playerRuntimes.get(sessionId);
    if (runtime === undefined) {
      return;
    }
    runtime.chatText = trimmed;
    runtime.chatTimer = CHAT_BUBBLE_DURATION_SEC;
    runtime.lastSeenChatAt = Date.now();
    runtime.nodTimer = Math.max(runtime.nodTimer, 0.55);
  }

  public triggerSelfDrop(floorId: FloorId, direction: 'up' | 'down'): void {
    this.setFloor(floorId, direction);
    this.selfDropPending = true;
    const self = this.getSelfRuntime();
    if (self !== null) {
      this.applySelfDropBounce(self);
      this.selfDropPending = false;
    }
  }

  public setLocalKeys(keys: { readonly left: boolean; readonly right: boolean }): void {
    this.localKeys = { left: keys.left, right: keys.right };
  }

  public localHop(): void {
    const self = this.getSelfRuntime();
    if (self !== null) {
      this.applyAction(self, 'hop');
    }
    this.callbacks.onLocalAction('hop');
  }

  public localNod(): void {
    const self = this.getSelfRuntime();
    if (self !== null) {
      this.applyAction(self, 'nod');
    }
    this.callbacks.onLocalAction('nod');
  }

  public start(): void {
    if (this.destroyed || this.running) {
      return;
    }
    this.running = true;
    this.lastFrameMs = performance.now();
    this.rafId = requestAnimationFrame(this.tick);
  }

  public destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver?.disconnect();
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerleave', this.handlePointerLeave);
    this.canvas.removeEventListener('click', this.handleClick);
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.handleWindowResize);
    }
  }

  private getSelfRuntime(): PlayerRuntime | null {
    if (this.selfSessionId === null) {
      return null;
    }
    return this.playerRuntimes.get(this.selfSessionId) ?? null;
  }

  private applySelfDropBounce(runtime: PlayerRuntime): void {
    runtime.hopHeight = 46;
    runtime.hopVel = 95;
    runtime.nodTimer = 1.25;
    runtime.moodOverride = 'celebrate';
    runtime.moodOverrideTimer = 1.6;
    runtime.dropHighlightTimer = 1.2;
  }

  private applyAction(motion: AvatarMotion, action: 'hop' | 'nod'): void {
    if (action === 'hop') {
      if (motion.hopHeight <= 2) {
        motion.hopVel = HOP_INITIAL_VEL;
      } else {
        motion.hopVel = Math.max(motion.hopVel, HOP_INITIAL_VEL * 0.72);
      }
      motion.moodOverride = 'happy';
      motion.moodOverrideTimer = 0.75;
    } else {
      motion.nodTimer = 1.15;
      motion.nodPhase = 0;
    }
  }

  private initAmbientProps(): void {
    const rng = mulberry32(hashSeed('blepblep-tower-stage'));

    for (let i = 0; i < 6; i += 1) {
      this.clouds.push({
        x: (i / 6) * 1.15,
        yRatio: 0.14 + (i % 3) * 0.11 + rng() * 0.05,
        width: 82 + rng() * 68,
        height: 30 + rng() * 18,
        speed: 0.008 + rng() * 0.011,
        alpha: 0.52 + rng() * 0.28,
      });
    }

    for (let i = 0; i < 38; i += 1) {
      this.rain.push({
        x: rng(),
        y: rng(),
        length: 12 + rng() * 16,
        speed: 0.55 + rng() * 0.35,
        alpha: 0.16 + rng() * 0.22,
      });
    }

    for (let i = 0; i < 24; i += 1) {
      this.motes.push({
        x: rng(),
        y: rng(),
        speedY: 0.028 + rng() * 0.036,
        swayAmp: 6 + rng() * 14,
        phase: rng() * Math.PI * 2,
        radius: 1.6 + rng() * 2.4,
        alpha: 0.35 + rng() * 0.45,
      });
    }

    for (let i = 0; i < 6; i += 1) {
      this.lanterns.push({
        normX: 0.16 + i * 0.15 + (rng() - 0.5) * 0.04,
        yRatio: 0.22 + (i % 2) * 0.13 + rng() * 0.06,
        bobAmp: 4 + rng() * 4.5,
        phase: rng() * Math.PI * 2,
        scale: 0.82 + rng() * 0.28,
        tintIndex: i % 3,
      });
    }

    const leftOffsets = [10, 24, 40, 56, 72];
    const rightOffsets = [12, 28, 44, 60, 76];
    let idx = 0;
    for (const off of leftOffsets) {
      this.reeds.push({
        index: idx,
        side: 'left',
        offset: off,
        height: 44 + (idx % 3) * 12,
        seed: 410 + idx * 17,
        bend: 0,
        bendVel: 0,
        pluckCooldown: 0,
      });
      idx += 1;
    }
    for (const off of rightOffsets) {
      this.reeds.push({
        index: idx,
        side: 'right',
        offset: off,
        height: 46 + (idx % 3) * 11,
        seed: 510 + idx * 19,
        bend: 0,
        bendVel: 0,
        pluckCooldown: 0,
      });
      idx += 1;
    }
  }

  private rebuildNpcRuntimes(npcs: readonly NpcTrader[]): void {
    const keepWallets = new Set<string>();
    const count = Math.max(1, npcs.length);

    for (let i = 0; i < npcs.length; i += 1) {
      const npc = npcs[i]!;
      keepWallets.add(npc.wallet);
      const existing = this.npcRuntimes.get(npc.wallet);
      if (existing !== undefined) {
        existing.npc = npc;
        continue;
      }

      const rng = mulberry32(hashSeed(npc.seed ^ 0x5bf03635));
      const slotCenter = (i + 0.5) / count;
      const jitter = (rng() - 0.5) * (0.55 / count);
      const startNormX = clamp(0.08 + slotCenter * 0.84 + jitter, 0.08, 0.92);
      const motion = createMotion(startNormX, npc.seed);
      motion.laneOffset = ((i % 3) - 1) * 11 + (rng() - 0.5) * 6;

      this.npcRuntimes.set(npc.wallet, {
        ...motion,
        npc,
        pauseTimer: 0.9 + rng() * 3.4,
        wanderSpeed: 0.042 + rng() * 0.028,
        speechTimer: 0,
        speechDuration: NPC_SPEECH_DURATION_SEC,
      });
    }

    for (const wallet of [...this.npcRuntimes.keys()]) {
      if (!keepWallets.has(wallet)) {
        this.npcRuntimes.delete(wallet);
      }
    }
  }

  private measureCanvas(): void {
    const rect = this.canvas.getBoundingClientRect();
    const parent = this.canvas.parentElement;
    const rawW = rect.width > 10 ? rect.width : (parent?.clientWidth ?? 960);
    const rawH = rect.height > 10 ? rect.height : (parent?.clientHeight ?? 540);
    const nextW = Math.max(320, Math.round(rawW));
    const nextH = Math.max(260, Math.round(rawH));
    const nextDpr =
      typeof window !== 'undefined'
        ? Math.max(1, Math.min(2, window.devicePixelRatio || 1))
        : 1;

    if (nextW === this.width && nextH === this.height && nextDpr === this.dpr) {
      return;
    }
    this.width = nextW;
    this.height = nextH;
    this.dpr = nextDpr;
    this.canvas.width = Math.round(nextW * nextDpr);
    this.canvas.height = Math.round(nextH * nextDpr);
    this.geo = computeGeometry(nextW, nextH);
  }

  private readonly handleWindowResize = (): void => {
    this.measureCanvas();
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    this.pointerX = event.clientX - rect.left;
    this.pointerY = event.clientY - rect.top;
    this.pointerClientX = event.clientX;
    this.pointerClientY = event.clientY;
    this.pointerInside = true;

    if (this.floorId === 2) {
      this.brushReedsAt(this.pointerX, this.pointerY, false);
    }
    this.updateHoverFromPointer(true);
  };

  private readonly handlePointerLeave = (): void => {
    this.pointerInside = false;
    this.pointerX = -1;
    this.pointerY = -1;
    this.clearHover();
  };

  private readonly handleClick = (event: MouseEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;

    const hit = this.hitTest(px, py);
    if (hit !== null) {
      if (hit.target.kind === 'npc') {
        const npcRt = this.npcRuntimes.get(hit.target.npc.wallet);
        if (npcRt !== undefined) {
          this.applyAction(npcRt, 'nod');
        }
      } else {
        const playerRt = this.playerRuntimes.get(hit.target.player.sessionId);
        if (playerRt !== undefined) {
          this.applyAction(playerRt, 'nod');
        }
      }
      this.callbacks.onSelect(hit.target);
      return;
    }

    if (this.floorId === 2) {
      this.brushReedsAt(px, py, true);
    }
  };

  private clearHover(): void {
    if (this.hoveredKey !== null || this.hoveredTarget !== null) {
      this.hoveredKey = null;
      this.hoveredTarget = null;
      this.canvas.style.cursor = 'default';
      this.callbacks.onHover(null, this.pointerClientX, this.pointerClientY);
    }
  }

  private hitTest(x: number, y: number): HitRegion | null {
    for (let i = this.hitRegions.length - 1; i >= 0; i -= 1) {
      const region = this.hitRegions[i]!;
      if (pointInRect(x, y, region.rect)) {
        return region;
      }
    }
    return null;
  }

  private updateHoverFromPointer(pointerMoved: boolean): void {
    if (!this.pointerInside) {
      return;
    }
    const hit = this.hitTest(this.pointerX, this.pointerY);
    if (hit !== null) {
      this.canvas.style.cursor = 'pointer';
      if (hit.key !== this.hoveredKey || pointerMoved) {
        this.hoveredKey = hit.key;
        this.hoveredTarget = hit.target;
        this.callbacks.onHover(hit.target, this.pointerClientX, this.pointerClientY);
      }
      return;
    }

    const overReed = this.floorId === 2 && this.findReedAt(this.pointerX, this.pointerY) !== null;
    this.canvas.style.cursor = overReed ? 'pointer' : 'default';
    if (this.hoveredKey !== null) {
      this.hoveredKey = null;
      this.hoveredTarget = null;
      this.callbacks.onHover(null, this.pointerClientX, this.pointerClientY);
    }
  }

  private reedBasePosition(reed: ReedProp): Point {
    const baseY = this.geo.deckY + 14;
    if (reed.side === 'left') {
      return { x: this.geo.shaft.x + this.geo.shaft.w + reed.offset, y: baseY };
    }
    return { x: this.geo.width - reed.offset, y: baseY };
  }

  private findReedAt(x: number, y: number): ReedProp | null {
    for (const reed of this.reeds) {
      const base = this.reedBasePosition(reed);
      if (
        Math.abs(x - (base.x + reed.bend * 0.45)) <= 13 &&
        y <= base.y + 6 &&
        y >= base.y - reed.height - 10
      ) {
        return reed;
      }
    }
    return null;
  }

  private brushReedsAt(x: number, y: number, isClick: boolean): void {
    const reed = this.findReedAt(x, y);
    if (reed === null) {
      return;
    }
    const base = this.reedBasePosition(reed);
    const dir = x >= base.x ? -1 : 1;
    reed.bendVel += dir * (isClick ? 210 : 95);
    if (isClick || reed.pluckCooldown <= 0) {
      reed.pluckCooldown = 0.28;
      this.callbacks.onReedPluck?.(reed.index);
    }
  }

  private readonly tick = (nowMs: number): void => {
    if (!this.running || this.destroyed) {
      return;
    }
    const dt = clamp((nowMs - this.lastFrameMs) / 1000, 0.001, 0.05);
    this.lastFrameMs = nowMs;
    this.elapsedSeconds += dt;

    this.update(dt, nowMs);
    this.render();

    this.rafId = requestAnimationFrame(this.tick);
  };

  private update(dt: number, nowMs: number): void {
    if (this.transitionProgress < 1) {
      this.transitionProgress = Math.min(1, this.transitionProgress + dt / FLOOR_TRANSITION_SEC);
      if (this.transitionProgress >= 1) {
        this.transitionDir = null;
      }
    }

    for (const cloud of this.clouds) {
      cloud.x += cloud.speed * dt;
      if (cloud.x > 1.22) {
        cloud.x = -0.22;
      }
    }

    if (this.floorId === 1) {
      for (const drop of this.rain) {
        drop.x -= drop.speed * 0.14 * dt;
        drop.y += drop.speed * dt;
        if (drop.y > 1.05 || drop.x < -0.05) {
          drop.y = -0.08;
          drop.x = ((drop.x + 1.18) % 1.12);
        }
      }
    }

    if (this.floorId === 2) {
      for (const reed of this.reeds) {
        const breeze = Math.sin(this.elapsedSeconds * 1.65 + reed.seed * 0.13) * 6.5;
        const accel = (breeze - reed.bend) * 26 - reed.bendVel * 3.8;
        reed.bendVel += accel * dt;
        reed.bend = clamp(reed.bend + reed.bendVel * dt, -26, 26);
        if (reed.pluckCooldown > 0) {
          reed.pluckCooldown = Math.max(0, reed.pluckCooldown - dt);
        }
      }
    }

    if (this.floorId === 5) {
      for (const mote of this.motes) {
        mote.y -= mote.speedY * dt;
        if (mote.y < -0.06) {
          mote.y = 1.04;
        }
      }
    }

    this.updateNpcs(dt);
    this.updatePlayers(dt, nowMs);
  }

  private updateCommonMotion(motion: AvatarMotion, dt: number, vxNorm: number): void {
    motion.flapPhase += dt * (Math.abs(vxNorm) > 0.01 ? 7.8 : 2.5);
    if (Math.abs(vxNorm) > 0.008) {
      motion.walkPhase += dt * (7.2 + Math.abs(vxNorm) * 24);
    } else {
      motion.walkPhase *= Math.max(0, 1 - dt * 5);
    }

    const targetLagX = clamp(-vxNorm * 16, -4.5, 4.5);
    motion.bellyLagX += (targetLagX - motion.bellyLagX) * Math.min(1, dt * 8);

    if (motion.hopHeight > 0 || motion.hopVel > 0) {
      motion.hopHeight += motion.hopVel * dt;
      motion.hopVel -= HOP_GRAVITY * dt;
      if (motion.hopHeight <= 0) {
        motion.hopHeight = 0;
        motion.hopVel = 0;
        motion.bellyLagY = 2.6;
      }
    }
    motion.bellyLagY += (0 - motion.bellyLagY) * Math.min(1, dt * 10);

    if (motion.nodTimer > 0) {
      motion.nodTimer = Math.max(0, motion.nodTimer - dt);
      motion.nodPhase += dt * 11.5;
      if (motion.nodTimer === 0) {
        motion.nodPhase = 0;
      }
    }

    if (motion.moodOverrideTimer > 0) {
      motion.moodOverrideTimer = Math.max(0, motion.moodOverrideTimer - dt);
      if (motion.moodOverrideTimer === 0) {
        motion.moodOverride = null;
      }
    }

    if (motion.blinkDuration > 0) {
      motion.blinkDuration = Math.max(0, motion.blinkDuration - dt);
    } else {
      motion.blinkTimer -= dt;
      if (motion.blinkTimer <= 0) {
        motion.blinkDuration = 0.14;
        motion.blinkTimer = 2.4 + ((hashSeed(Math.round(this.elapsedSeconds * 1000) ^ Math.round(motion.normX * 999)) % 35) / 10);
      }
    }
  }

  private updateNpcs(dt: number): void {
    const list = [...this.npcRuntimes.values()];
    let activeSpeakers = 0;

    for (const rt of list) {
      if (rt.speechTimer > 0) {
        rt.speechTimer = Math.max(0, rt.speechTimer - dt);
        if (rt.speechTimer > 0) {
          activeSpeakers += 1;
        }
      }

      let vxNorm = 0;
      const diff = rt.targetNormX - rt.normX;
      if (Math.abs(diff) > 0.008) {
        const step = Math.sign(diff) * Math.min(Math.abs(diff), rt.wanderSpeed * dt);
        rt.normX = clamp(rt.normX + step, 0.06, 0.94);
        rt.facing = diff >= 0 ? 1 : -1;
        vxNorm = step / dt;
      } else {
        rt.pauseTimer -= dt;
        if (rt.pauseTimer <= 0) {
          const rng = mulberry32(
            hashSeed(rt.npc.seed ^ Math.round(this.elapsedSeconds * 97)),
          );
          const roll = rng();
          if (roll < 0.24) {
            this.applyAction(rt, 'nod');
            rt.pauseTimer = 1.6 + rng() * 2.4;
          } else if (roll < 0.36 && this.floorId >= 3) {
            this.applyAction(rt, 'hop');
            rt.pauseTimer = 1.8 + rng() * 2.4;
          } else {
            const delta = (rng() - 0.5) * 0.28;
            rt.targetNormX = clamp(rt.normX + delta, 0.08, 0.92);
            rt.pauseTimer = 2.2 + rng() * 3.8;
          }
        }
      }

      this.updateCommonMotion(rt, dt, vxNorm);
    }

    if (list.length > 0) {
      const targetMaxSpeakers = list.length >= 4 && !this.geo.isCompact ? 2 : 1;
      this.npcSpeechCooldown -= dt;
      if (this.npcSpeechCooldown <= 0 && activeSpeakers < targetMaxSpeakers) {
        const picked = this.pickNextNpcSpeaker(list);
        if (picked !== null) {
          picked.speechTimer = picked.speechDuration;
          picked.nodTimer = Math.max(picked.nodTimer, 0.65);
          this.npcSpeechCooldown = targetMaxSpeakers === 2 ? 3.1 : 4.2;
        } else {
          this.npcSpeechCooldown = 1.5;
        }
      }
    }
  }

  private pickNextNpcSpeaker(list: readonly NpcRuntime[]): NpcRuntime | null {
    const active = list.filter((rt) => rt.speechTimer > 0);
    for (let attempt = 0; attempt < list.length; attempt += 1) {
      const idx = (this.npcSpeechCursor + attempt) % list.length;
      const candidate = list[idx]!;
      if (candidate.speechTimer > 0 || candidate.npc.quote.trim().length === 0) {
        continue;
      }
      const tooCloseToSpeaker = active.some(
        (other) => Math.abs(other.normX - candidate.normX) < 0.28,
      );
      if (tooCloseToSpeaker && list.length > 2) {
        continue;
      }
      this.npcSpeechCursor = (idx + 1) % list.length;
      return candidate;
    }
    return null;
  }

  private updatePlayers(dt: number, nowMs: number): void {
    for (const rt of this.playerRuntimes.values()) {
      const isSelf =
        this.selfSessionId !== null && rt.player.sessionId === this.selfSessionId;

      if (rt.chatTimer > 0) {
        rt.chatTimer = Math.max(0, rt.chatTimer - dt);
        if (rt.chatTimer === 0) {
          rt.chatText = null;
        }
      }
      if (rt.dropHighlightTimer > 0) {
        rt.dropHighlightTimer = Math.max(0, rt.dropHighlightTimer - dt);
      }

      let vxNorm = 0;
      if (isSelf) {
        const dir = (this.localKeys.right ? 1 : 0) - (this.localKeys.left ? 1 : 0);
        if (dir !== 0) {
          const prevX = rt.normX;
          rt.normX = clamp(rt.normX + dir * LOCAL_MOVE_SPEED * dt, 0.04, 0.96);
          rt.targetNormX = rt.normX;
          rt.facing = dir > 0 ? 1 : -1;
          vxNorm = (rt.normX - prevX) / dt;
          this.localWasMoving = true;
          this.lastLocalMoveAtMs = nowMs;

          if (nowMs - this.lastLocalMoveEmitMs >= LOCAL_MOVE_THROTTLE_MS) {
            this.lastLocalMoveEmitMs = nowMs;
            this.callbacks.onLocalMove(rt.normX, rt.facing);
          }
        } else {
          if (this.localWasMoving) {
            this.localWasMoving = false;
            this.lastLocalMoveEmitMs = nowMs;
            this.callbacks.onLocalMove(rt.normX, rt.facing);
          }
          const diff = rt.targetNormX - rt.normX;
          if (Math.abs(diff) > 0.004) {
            const step = diff * Math.min(1, dt * 8);
            rt.normX = clamp(rt.normX + step, 0.04, 0.96);
            vxNorm = step / dt;
          }
        }
      } else {
        const diff = rt.targetNormX - rt.normX;
        if (Math.abs(diff) > 0.003) {
          const step = diff * Math.min(1, dt * 9);
          rt.normX = clamp(rt.normX + step, 0.04, 0.96);
          vxNorm = step / dt;
          if (Math.abs(diff) > 0.01) {
            rt.facing = diff >= 0 ? 1 : -1;
          }
        }
      }

      this.updateCommonMotion(rt, dt, vxNorm);
    }
  }

  private normToStageX(normX: number): number {
    return this.geo.walkMinX + clamp(normX, 0, 1) * (this.geo.walkMaxX - this.geo.walkMinX);
  }

  private render(): void {
    const ctx = this.ctx;
    const boilFrame = getBoilFrame(this.elapsedSeconds, 7);

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this.drawBackdrop(ctx);

    let slideY = 0;
    if (this.transitionDir !== null && this.transitionProgress < 1) {
      const eased = easeOutCubic(this.transitionProgress);
      const travel = this.height * 0.22;
      slideY = this.transitionDir === 'up' ? -(1 - eased) * travel : (1 - eased) * travel;
    }

    ctx.save();
    ctx.translate(0, slideY);

    this.drawFloorAtmosphereBack(ctx, boilFrame);
    this.drawFloorDeck(ctx, boilFrame);
    this.drawFloorPlaque(ctx, boilFrame);
    this.drawElevatorShaft(ctx, boilFrame);

    this.hitRegions = [];
    this.drawAvatarsAndBubbles(ctx, boilFrame);

    this.drawFloorAtmosphereFront(ctx);
    ctx.restore();

    ctx.restore();

    if (this.pointerInside) {
      this.updateHoverFromPointer(false);
    }
  }

  private drawBackdrop(ctx: CanvasRenderingContext2D): void {
    const pattern = createPaperPattern(ctx, this.theme);
    if (pattern !== null) {
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, this.width, this.height);
    } else {
      ctx.fillStyle = this.theme.bg;
      ctx.fillRect(0, 0, this.width, this.height);
    }

    const skyGrad = ctx.createLinearGradient(0, 0, 0, this.geo.deckY);
    if (this.floorId === 5) {
      skyGrad.addColorStop(0, hexToRgba(this.theme.gold, 0.2));
      skyGrad.addColorStop(0.65, hexToRgba(this.theme.bg, 0.04));
      skyGrad.addColorStop(1, hexToRgba(this.theme.bgWarm, 0.34));
    } else if (this.floorId === 4) {
      skyGrad.addColorStop(0, hexToRgba(this.theme.tangerine, 0.14));
      skyGrad.addColorStop(0.55, hexToRgba(this.theme.ochre, 0.12));
      skyGrad.addColorStop(1, hexToRgba(this.theme.bgWarm, 0.3));
    } else if (this.floorId === 1) {
      skyGrad.addColorStop(0, hexToRgba(this.theme.cobalt, 0.18));
      skyGrad.addColorStop(1, hexToRgba(this.theme.bgWarm, 0.34));
    } else {
      skyGrad.addColorStop(0, hexToRgba(this.theme.cobalt, 0.09));
      skyGrad.addColorStop(1, hexToRgba(this.theme.bgWarm, 0.25));
    }
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, this.width, this.geo.deckY);

    drawDitherRect(
      ctx,
      0,
      this.geo.deckY - 14,
      this.width,
      14,
      hexToRgba(this.theme.cobalt, 0.12),
      0.24,
    );
  }

  private drawFloorAtmosphereBack(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    const t = this.elapsedSeconds;

    if (this.floorId === 5) {
      const sunX = this.width * 0.72;
      const sunY = this.geo.deckY * 0.44;
      const sunR = clamp(Math.min(this.width, this.height) * 0.19, 64, 128);
      drawStippledSunburst(ctx, sunX, sunY, sunR, this.theme, t * 0.08);
    }

    const cloudAlphaScale = this.floorId === 5 ? 0.55 : this.floorId === 4 ? 0.95 : 0.82;
    for (const cloud of this.clouds) {
      const cx = cloud.x * this.width;
      const cy = cloud.yRatio * this.geo.deckY;
      drawPastelCloud(
        ctx,
        cx,
        cy,
        cloud.width,
        cloud.height,
        this.theme,
        cloud.alpha * cloudAlphaScale,
      );
    }

    if (this.floorId === 1) {
      this.drawBasementAtmosphere(ctx, boilFrame);
    } else if (this.floorId === 2) {
      this.drawLobbyBackdropDetails(ctx);
    } else if (this.floorId === 3) {
      this.drawTradingBackdropDetails(ctx, boilFrame);
    } else if (this.floorId === 4) {
      this.drawSkyDeckBackdropDetails(ctx, boilFrame);
    } else if (this.floorId === 5) {
      this.drawPenthouseBackdropDetails(ctx, boilFrame);
    }
  }

  private drawBasementAtmosphere(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    ctx.save();
    ctx.lineCap = 'round';
    for (const drop of this.rain) {
      const rx = drop.x * this.width;
      const ry = drop.y * (this.geo.deckY + 8);
      ctx.strokeStyle = hexToRgba(this.theme.cobalt, drop.alpha);
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx - drop.length * 0.22, ry + drop.length);
      ctx.stroke();
    }
    ctx.restore();

    const postPositions = [
      this.geo.walkMinX - 10,
      this.geo.walkMaxX + 8,
    ];
    for (let i = 0; i < postPositions.length; i += 1) {
      const px = postPositions[i]!;
      const baseY = this.geo.deckY + 6;
      const topY = baseY - (this.geo.isCompact ? 76 : 96);

      drawInkPath(
        ctx,
        [
          { x: px, y: baseY },
          { x: px, y: topY },
          { x: px + (i === 0 ? 18 : -18), y: topY },
        ],
        {
          strokeStyle: this.theme.inkSoft,
          lineWidth: 2.2,
          wobble: 0.55,
          doublePass: true,
          seed: 101 + i * 31,
          boilFrame,
        },
      );

      const lx = px + (i === 0 ? 18 : -18);
      const ly = topY + 12;
      const flicker = 0.82 + Math.sin(this.elapsedSeconds * 3.1 + i * 1.7) * 0.14;
      const glow = ctx.createRadialGradient(lx, ly + 4, 2, lx, ly + 4, 34 * flicker);
      glow.addColorStop(0, hexToRgba(this.theme.gold, 0.52 * flicker));
      glow.addColorStop(0.55, hexToRgba(this.theme.ochre, 0.18 * flicker));
      glow.addColorStop(1, hexToRgba(this.theme.ochre, 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(lx, ly + 4, 34 * flicker, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.roundRect(lx - 5.5, ly - 4, 11, 14, 2.5);
      ctx.fillStyle = this.theme.gold;
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = this.theme.ink;
      ctx.stroke();

      ctx.fillStyle = '#FFFDF0';
      ctx.beginPath();
      ctx.arc(lx, ly + 3, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawLobbyBackdropDetails(ctx: CanvasRenderingContext2D): void {
    const horizonY = this.geo.deckY;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, horizonY);
    ctx.quadraticCurveTo(this.width * 0.28, horizonY - 26, this.width * 0.56, horizonY - 6);
    ctx.quadraticCurveTo(this.width * 0.8, horizonY - 22, this.width, horizonY - 4);
    ctx.lineTo(this.width, horizonY + 4);
    ctx.lineTo(0, horizonY + 4);
    ctx.closePath();
    ctx.fillStyle = hexToRgba(this.theme.verdigris, 0.14);
    ctx.fill();
    ctx.restore();

    for (const reed of this.reeds) {
      const base = this.reedBasePosition(reed);
      drawSwayingReed(
        ctx,
        base.x,
        base.y,
        reed.height,
        reed.bend,
        this.theme,
        reed.seed,
      );
    }
  }

  private drawTradingBackdropDetails(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    const boardW = this.geo.isCompact ? 168 : 228;
    const boardH = this.geo.isCompact ? 54 : 64;
    const boardX = this.width - boardW - (this.geo.isCompact ? 16 : 32);
    const boardY = this.geo.plaque.y;

    if (boardX > this.geo.plaque.x + this.geo.plaque.w + 14) {
      drawInkRoundedRect(ctx, boardX, boardY, boardW, boardH, 9, {
        fillStyle: this.theme.surface,
        strokeStyle: this.theme.inkSoft,
        lineWidth: 1.65,
        washColor: this.theme.cobalt,
        washAlpha: 0.24,
        theme: this.theme,
        seed: 303,
        boilFrame,
      });

      drawStenciledTag(ctx, boardX + 10, boardY + 14, 'SOL TRENCH TAPE', this.theme, {
        fontSize: 8.5,
        paddingX: 5,
        paddingY: 2,
        borderColor: this.theme.cobalt,
        dotColor: this.theme.verdigris,
      });

      const barCount = 12;
      const startX = boardX + 12;
      const baseY = boardY + boardH - 12;
      const stepX = (boardW - 24) / barCount;
      for (let i = 0; i < barCount; i += 1) {
        const wave = Math.sin(this.elapsedSeconds * 1.4 + i * 0.72);
        const barH = 7 + Math.abs(wave) * 16;
        const up = wave >= -0.15;
        const bx = startX + i * stepX;
        ctx.fillStyle = up ? this.theme.verdigris : this.theme.vermilion;
        ctx.strokeStyle = this.theme.ink;
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.roundRect(bx, baseY - barH, Math.max(5, stepX - 4), barH, 1.5);
        ctx.fill();
        ctx.stroke();
      }
    }

    const railY = this.geo.deckY - 22;
    drawCircuitRail(
      ctx,
      [
        { x: this.geo.walkMinX - 18, y: railY },
        { x: this.geo.walkMinX + 42, y: railY },
        { x: this.geo.walkMinX + 58, y: railY + 12 },
        { x: this.geo.walkMaxX + 16, y: railY + 12 },
      ],
      this.theme,
      {
        color: this.theme.cobalt,
        pulseColor: this.theme.gold,
        lineWidth: 1.7,
        pulseProgress: (this.elapsedSeconds * 0.18) % 1,
        beadCount: 4,
      },
    );
  }

  private drawSkyDeckBackdropDetails(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    const railTopY = this.geo.deckY - 34;
    const leftX = this.geo.shaft.x + this.geo.shaft.w + 10;
    const rightX = this.width - 18;

    drawInkPath(
      ctx,
      [
        { x: leftX, y: railTopY },
        { x: rightX, y: railTopY },
      ],
      {
        strokeStyle: this.theme.inkSoft,
        lineWidth: 2.2,
        wobble: 0.65,
        seed: 404,
        boilFrame,
      },
    );
    drawInkPath(
      ctx,
      [
        { x: leftX, y: railTopY + 14 },
        { x: rightX, y: railTopY + 14 },
      ],
      {
        strokeStyle: hexToRgba(this.theme.inkSoft, 0.55),
        lineWidth: 1.25,
        wobble: 0.45,
        doublePass: false,
        seed: 405,
        boilFrame,
      },
    );

    const spacing = this.geo.isCompact ? 34 : 44;
    for (let x = leftX + 14; x < rightX - 10; x += spacing) {
      ctx.beginPath();
      ctx.moveTo(x, railTopY);
      ctx.lineTo(x, this.geo.deckY);
      ctx.strokeStyle = hexToRgba(this.theme.inkSoft, 0.6);
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    const lanternTints = [this.theme.gold, this.theme.tangerine, this.theme.ochre];
    for (const lantern of this.lanterns) {
      const lx = this.normToStageX(lantern.normX);
      const ly =
        lantern.yRatio * this.geo.deckY +
        Math.sin(this.elapsedSeconds * 1.3 + lantern.phase) * lantern.bobAmp;
      const tint = lanternTints[lantern.tintIndex] ?? this.theme.gold;
      const r = 10 * lantern.scale;

      const glow = ctx.createRadialGradient(lx, ly, 2, lx, ly, r * 2.8);
      glow.addColorStop(0, hexToRgba(this.theme.gold, 0.46));
      glow.addColorStop(1, hexToRgba(tint, 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(lx, ly, r * 2.8, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.translate(lx, ly);
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 0.82, r, 0, 0, Math.PI * 2);
      ctx.fillStyle = tint;
      ctx.fill();
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = this.theme.ink;
      ctx.stroke();

      ctx.beginPath();
      ctx.ellipse(0, 0, r * 0.36, r * 0.82, 0, 0, Math.PI * 2);
      ctx.strokeStyle = hexToRgba(this.theme.surface, 0.55);
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = this.theme.inkSoft;
      ctx.fillRect(-r * 0.38, -r - 1.5, r * 0.76, 2.5);
      ctx.fillRect(-r * 0.32, r - 1, r * 0.64, 2.2);
      ctx.restore();
    }
  }

  private drawPenthouseBackdropDetails(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    const railTopY = this.geo.deckY - 30;
    const leftX = this.geo.shaft.x + this.geo.shaft.w + 10;
    const rightX = this.width - 18;

    drawInkPath(
      ctx,
      [
        { x: leftX, y: railTopY },
        { x: rightX, y: railTopY },
      ],
      {
        strokeStyle: this.theme.cobalt,
        lineWidth: 2.3,
        wobble: 0.6,
        seed: 505,
        boilFrame,
      },
    );

    const archSpan = this.geo.isCompact ? 42 : 56;
    ctx.save();
    ctx.strokeStyle = hexToRgba(this.theme.cobalt, 0.45);
    ctx.lineWidth = 1.4;
    for (let x = leftX + 12; x + archSpan < rightX; x += archSpan) {
      ctx.beginPath();
      ctx.arc(x + archSpan * 0.5, this.geo.deckY, archSpan * 0.42, Math.PI, 0);
      ctx.stroke();
    }
    ctx.restore();

    const sealX = this.width - (this.geo.isCompact ? 38 : 54);
    const sealY = this.geo.plaque.y + 30;
    if (sealX - 30 > this.geo.plaque.x + this.geo.plaque.w) {
      const pulse = (this.elapsedSeconds * 0.45) % 1;
      drawWaxSeal(
        ctx,
        sealX,
        sealY,
        this.geo.isCompact ? 20 : 25,
        'F5',
        this.theme.cobalt,
        this.theme,
        pulse,
      );
    }
  }

  private drawFloorDeck(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    const { deckY, deckHeight, width } = this.geo;

    ctx.fillStyle = this.theme.surface;
    ctx.fillRect(0, deckY, width, deckHeight);

    const floorTint =
      this.floorId === 1
        ? hexToRgba(this.theme.taupe, 0.24)
        : this.floorId === 2
          ? hexToRgba(this.theme.verdigris, 0.14)
          : this.floorId === 3
            ? hexToRgba(this.theme.cobalt, 0.11)
            : this.floorId === 4
              ? hexToRgba(this.theme.tangerine, 0.14)
              : hexToRgba(this.theme.gold, 0.18);
    ctx.fillStyle = floorTint;
    ctx.fillRect(0, deckY, width, deckHeight);

    drawDitherRect(
      ctx,
      0,
      deckY + deckHeight - 24,
      width,
      24,
      hexToRgba(this.theme.inkSoft, 0.1),
      0.28,
    );

    if (this.floorId === 1) {
      ctx.save();
      ctx.strokeStyle = hexToRgba(this.theme.inkSoft, 0.2);
      ctx.lineWidth = 1.2;
      for (let row = 1; row <= 3; row += 1) {
        const y = deckY + (deckHeight / 4) * row;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }
      const plankW = 92;
      for (let row = 0; row < 4; row += 1) {
        const y0 = deckY + (deckHeight / 4) * row;
        const y1 = deckY + (deckHeight / 4) * (row + 1);
        const shift = (row % 2) * 46;
        for (let x = shift; x < width; x += plankW) {
          ctx.beginPath();
          ctx.moveTo(x, y0);
          ctx.lineTo(x, y1);
          ctx.stroke();
        }
      }
      ctx.restore();
    } else if (this.floorId === 2) {
      const matX = this.geo.shaft.x + this.geo.shaft.w + 26;
      const matY = deckY + deckHeight * 0.26;
      const matW = this.geo.isCompact ? 82 : 112;
      const matH = 34;
      drawInkRoundedRect(ctx, matX, matY, matW, matH, 6, {
        fillStyle: hexToRgba(this.theme.ochre, 0.45),
        strokeStyle: this.theme.inkSoft,
        lineWidth: 1.4,
        washColor: this.theme.verdigris,
        washAlpha: 0.22,
        theme: this.theme,
        seed: 202,
        boilFrame,
      });
      ctx.save();
      ctx.font = `700 9px ${MONO_FONT}`;
      ctx.fillStyle = this.theme.inkSoft;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('WELCOME', matX + matW * 0.5, matY + matH * 0.5);
      ctx.restore();
    } else if (this.floorId === 3) {
      drawCircuitRail(
        ctx,
        [
          { x: this.geo.walkMinX - 18, y: deckY + deckHeight - 16 },
          { x: this.geo.walkMaxX + 20, y: deckY + deckHeight - 16 },
        ],
        this.theme,
        {
          color: this.theme.cobalt,
          pulseColor: this.theme.verdigris,
          lineWidth: 1.8,
          pulseProgress: (1 - ((this.elapsedSeconds * 0.22) % 1)),
          beadCount: 5,
        },
      );
    }

    drawInkPath(
      ctx,
      [
        { x: 0, y: deckY },
        { x: width, y: deckY },
      ],
      {
        strokeStyle: this.theme.ink,
        lineWidth: 2.2,
        wobble: 0.8,
        stepLength: 24,
        doublePass: true,
        seed: 700 + this.floorId * 13,
        boilFrame,
      },
    );
  }

  private drawFloorPlaque(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    const spec = FLOORS[this.floorId];
    const { x, y, w, h } = this.geo.plaque;

    drawInkRoundedRect(ctx, x, y, w, h, 10, {
      fillStyle: this.theme.surface,
      strokeStyle: this.theme.ink,
      lineWidth: 1.8,
      washColor: this.theme.cobalt,
      washAlpha: 0.3,
      theme: this.theme,
      seed: 800 + this.floorId * 19,
      boilFrame,
    });

    const headline = `${spec.code} · ${spec.name.toUpperCase()} · ${spec.rangeLabel.toUpperCase()} REALIZED`;
    drawStenciledTag(ctx, x + 12, y + 19, headline, this.theme, {
      bgColor: hexToRgba(this.theme.cobalt, 0.16),
      textColor: this.theme.ink,
      borderColor: this.theme.cobalt,
      fontSize: this.geo.isCompact ? 8.8 : 10.2,
      paddingX: 7,
      paddingY: 3,
      dotColor: this.theme.cobalt,
    });

    ctx.save();
    ctx.font = `500 ${this.geo.isCompact ? 9.5 : 10.8}px ${MONO_FONT}`;
    ctx.fillStyle = this.theme.inkSoft;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const maxTaglineW = w - 24;
    let tagline = spec.tagline;
    if (ctx.measureText(tagline).width > maxTaglineW) {
      let end = tagline.length - 1;
      while (end > 4 && ctx.measureText(`${tagline.slice(0, end)}…`).width > maxTaglineW) {
        end -= 1;
      }
      tagline = `${tagline.slice(0, end).trimEnd()}…`;
    }
    ctx.fillText(tagline, x + 13, y + h - 15);
    ctx.restore();
  }

  private drawElevatorShaft(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    const { x, y, w, h } = this.geo.shaft;
    const isMoving = this.transitionDir !== null && this.transitionProgress < 1;
    const doorOpen = isMoving ? 0 : easeOutCubic(Math.min(1, this.transitionProgress * 1.4));

    drawInkRoundedRect(ctx, x, y, w, h, 8, {
      fillStyle: this.theme.surfaceAlt,
      strokeStyle: this.theme.ink,
      lineWidth: 1.85,
      washColor: this.theme.taupe,
      washAlpha: 0.28,
      theme: this.theme,
      seed: 601,
      boilFrame,
    });

    drawDitherRect(
      ctx,
      x + 6,
      y + 24,
      w - 12,
      h - 32,
      hexToRgba(this.theme.inkSoft, 0.14),
      0.22,
    );

    const cableScroll = isMoving
      ? (this.transitionDir === 'up' ? -1 : 1) * this.elapsedSeconds * 48
      : 0;
    ctx.save();
    ctx.strokeStyle = hexToRgba(this.theme.inkSoft, 0.55);
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 4]);
    ctx.lineDashOffset = cableScroll;
    const c1 = x + w * 0.36;
    const c2 = x + w * 0.64;
    ctx.beginPath();
    ctx.moveTo(c1, y + 22);
    ctx.lineTo(c1, y + h - 10);
    ctx.moveTo(c2, y + 22);
    ctx.lineTo(c2, y + h - 10);
    ctx.stroke();
    ctx.restore();

    drawStenciledTag(ctx, x + w * 0.5, y + 11, 'LIFT', this.theme, {
      align: 'center',
      fontSize: 8.5,
      paddingX: 5,
      paddingY: 2,
      bgColor: this.theme.surface,
      borderColor: this.theme.cobalt,
      textColor: this.theme.ink,
    });

    const indicatorStartY = y + 32;
    const indicatorStep = 14;
    for (let i = 0; i < FLOOR_IDS.length; i += 1) {
      const fid = FLOOR_IDS[FLOOR_IDS.length - 1 - i]!;
      const active = fid === this.floorId;
      const iy = indicatorStartY + i * indicatorStep;
      const ix = x + w * 0.5;
      ctx.beginPath();
      ctx.arc(ix, iy, active ? 5.2 : 3.4, 0, Math.PI * 2);
      ctx.fillStyle = active ? this.theme.cobalt : this.theme.surface;
      ctx.fill();
      ctx.lineWidth = 1.1;
      ctx.strokeStyle = this.theme.ink;
      ctx.stroke();

      if (active) {
        ctx.font = `700 7px ${MONO_FONT}`;
        ctx.fillStyle = contrastInkFor(this.theme.cobalt, this.theme);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(fid), ix, iy + 0.5);
      }
    }

    const carH = Math.min(78, Math.max(54, h * 0.28));
    const carW = w - 12;
    const carX = x + 6;
    const baseCarY = y + h - carH - 6;
    const carBounce = isMoving ? Math.sin(this.transitionProgress * Math.PI) * 14 : 0;
    const carY = baseCarY + (this.transitionDir === 'up' ? -carBounce : carBounce);

    ctx.save();
    ctx.fillStyle = hexToRgba(this.theme.gold, 0.25);
    ctx.fillRect(carX + 2, carY + 2, carW - 4, carH - 4);

    const halfDoorW = (carW - 4) * 0.5 * (1 - doorOpen * 0.72);
    ctx.fillStyle = this.theme.surface;
    ctx.strokeStyle = this.theme.ink;
    ctx.lineWidth = 1.3;
    ctx.fillRect(carX + 2, carY + 2, halfDoorW, carH - 4);
    ctx.strokeRect(carX + 2, carY + 2, halfDoorW, carH - 4);
    ctx.fillRect(carX + carW - 2 - halfDoorW, carY + 2, halfDoorW, carH - 4);
    ctx.strokeRect(carX + carW - 2 - halfDoorW, carY + 2, halfDoorW, carH - 4);

    drawInkRoundedRect(ctx, carX, carY, carW, carH, 4, {
      strokeStyle: this.theme.ink,
      lineWidth: 1.6,
      wobble: 0.45,
      doublePass: false,
      seed: 602,
      boilFrame,
    });
    ctx.restore();
  }

  private drawAvatarsAndBubbles(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    type DrawItem =
      | {
          readonly kind: 'npc';
          readonly key: string;
          readonly rt: NpcRuntime;
          readonly x: number;
          readonly y: number;
          readonly scale: number;
          readonly bubbleText: string | null;
          readonly bubbleAlpha: number;
        }
      | {
          readonly kind: 'player';
          readonly key: string;
          readonly rt: PlayerRuntime;
          readonly isSelf: boolean;
          readonly x: number;
          readonly y: number;
          readonly scale: number;
          readonly bubbleText: string | null;
          readonly bubbleAlpha: number;
        };

    const items: DrawItem[] = [];

    for (const rt of this.npcRuntimes.values()) {
      const x = this.normToStageX(rt.normX);
      const y = this.geo.groundY + rt.laneOffset;
      const scale = scaleForPnl(rt.npc.realizedPnlUsd, this.floorId);
      let bubbleAlpha = 0;
      if (rt.speechTimer > 0) {
        const elapsed = rt.speechDuration - rt.speechTimer;
        const fadeIn = clamp(elapsed / 0.32, 0, 1);
        const fadeOut = clamp(rt.speechTimer / 0.42, 0, 1);
        bubbleAlpha = Math.min(fadeIn, fadeOut);
      }
      items.push({
        kind: 'npc',
        key: `npc:${rt.npc.wallet}`,
        rt,
        x,
        y,
        scale,
        bubbleText: bubbleAlpha > 0.02 ? rt.npc.quote : null,
        bubbleAlpha,
      });
    }

    for (const rt of this.playerRuntimes.values()) {
      const isSelf =
        this.selfSessionId !== null && rt.player.sessionId === this.selfSessionId;
      const x = this.normToStageX(rt.normX);
      const y = this.geo.groundY + rt.laneOffset;
      const scale = scaleForPnl(rt.player.realizedPnlUsd, rt.player.earnedFloor);
      let bubbleAlpha = 0;
      if (rt.chatText !== null && rt.chatTimer > 0) {
        const elapsed = CHAT_BUBBLE_DURATION_SEC - rt.chatTimer;
        const fadeIn = clamp(elapsed / 0.2, 0, 1);
        const fadeOut = clamp(rt.chatTimer / 0.45, 0, 1);
        bubbleAlpha = Math.min(fadeIn, fadeOut);
      }
      items.push({
        kind: 'player',
        key: `player:${rt.player.sessionId}`,
        rt,
        isSelf,
        x,
        y,
        scale,
        bubbleText: bubbleAlpha > 0.02 ? rt.chatText : null,
        bubbleAlpha,
      });
    }

    items.sort((a, b) => a.y - b.y);

    for (const item of items) {
      const isHovered = this.hoveredKey === item.key;
      const blink = item.rt.blinkDuration > 0 ? 1 : 0;
      const hasPenthouseLantern = this.floorId === 5;
      const lanternGlow = 0.8 + Math.sin(this.elapsedSeconds * 3.4 + item.x * 0.05) * 0.18;

      if (item.kind === 'npc') {
        const { npc } = item.rt;
        const mood = item.rt.moodOverride ?? npc.mood;
        drawCritter(
          ctx,
          {
            x: item.x,
            y: item.y,
            role: roleForFloorAndSeed(this.floorId, npc.seed),
            species: npc.species,
            facing: item.rt.facing,
            scale: item.scale,
            accentColor: npc.accentColor,
            mood,
            nodPhase: item.rt.nodPhase,
            walkPhase: item.rt.walkPhase,
            flapPhase: item.rt.flapPhase,
            hopHeight: item.rt.hopHeight,
            blink,
            bellyLagX: item.rt.bellyLagX,
            bellyLagY: item.rt.bellyLagY,
            hasLantern: hasPenthouseLantern,
            lanternGlow,
            boilFrame,
            seed: npc.seed,
            label: npc.displayName,
            highlighted: isHovered,
          },
          this.theme,
        );

        if (npc.isSample) {
          drawStenciledTag(ctx, item.x, item.y + 34 * item.scale, 'DEMO', this.theme, {
            bgColor: '#FEF3C7',
            textColor: '#92400E',
            borderColor: '#D97706',
            fontSize: 8.5,
            paddingX: 5,
            paddingY: 2,
            bold: true,
          });
        }

        this.hitRegions.push({
          key: item.key,
          rect: {
            x: item.x - 28 * item.scale,
            y: item.y - 72 * item.scale - item.rt.hopHeight * item.scale,
            w: 56 * item.scale,
            h: 88 * item.scale,
          },
          target: { kind: 'npc', npc },
        });
      } else {
        const { player } = item.rt;
        const mood = item.rt.moodOverride ?? player.mood;
        const alpha = player.isSpectator ? 0.55 : 1;

        if (item.isSelf) {
          ctx.save();
          const pulse = 1 + Math.sin(this.elapsedSeconds * 3.2) * 0.08;
          ctx.beginPath();
          ctx.ellipse(
            item.x,
            item.y + 2,
            27 * item.scale * pulse,
            8.4 * item.scale * pulse,
            0,
            0,
            Math.PI * 2,
          );
          ctx.fillStyle = hexToRgba(this.theme.gold, 0.28);
          ctx.fill();
          ctx.lineWidth = 1.8;
          ctx.strokeStyle = this.theme.cobalt;
          ctx.stroke();

          if (item.rt.dropHighlightTimer > 0) {
            const p = 1 - item.rt.dropHighlightTimer / 1.2;
            ctx.beginPath();
            ctx.ellipse(
              item.x,
              item.y + 2,
              (28 + p * 34) * item.scale,
              (9 + p * 11) * item.scale,
              0,
              0,
              Math.PI * 2,
            );
            ctx.strokeStyle = hexToRgba(this.theme.gold, (1 - p) * 0.85);
            ctx.lineWidth = 2.4 * (1 - p * 0.5);
            ctx.stroke();
          }
          ctx.restore();
        }

        drawCritter(
          ctx,
          {
            x: item.x,
            y: item.y,
            role: item.isSelf ? 'keeper' : roleForFloorAndSeed(player.earnedFloor, player.seed),
            species: player.species,
            facing: item.rt.facing,
            scale: item.scale,
            accentColor: player.accentColor,
            mood,
            nodPhase: item.rt.nodPhase,
            walkPhase: item.rt.walkPhase,
            flapPhase: item.rt.flapPhase,
            hopHeight: item.rt.hopHeight,
            blink,
            bellyLagX: item.rt.bellyLagX,
            bellyLagY: item.rt.bellyLagY,
            hasLantern: hasPenthouseLantern || item.isSelf,
            lanternGlow,
            boilFrame,
            seed: player.seed,
            label: player.handle,
            highlighted: isHovered,
            alpha,
          },
          this.theme,
        );

        let badgeY = item.y + 28 * item.scale;
        if (item.isSelf) {
          drawStenciledTag(ctx, item.x, badgeY, 'YOU', this.theme, {
            align: 'center',
            fontSize: 8.5,
            paddingX: 6,
            paddingY: 2,
            chamfer: 2.5,
            bgColor: this.theme.cobalt,
            textColor: contrastInkFor(this.theme.cobalt, this.theme),
            borderColor: this.theme.ink,
          });
          badgeY += 15;
        }
        if (player.isSpectator) {
          drawStenciledTag(ctx, item.x, badgeY, 'SPECTATING', this.theme, {
            align: 'center',
            fontSize: 8,
            paddingX: 5,
            paddingY: 1.5,
            chamfer: 2,
            bgColor: this.theme.surfaceAlt,
            textColor: this.theme.inkSoft,
            borderColor: this.theme.inkMuted,
            alpha: 0.9,
          });
        }

        this.hitRegions.push({
          key: item.key,
          rect: {
            x: item.x - 28 * item.scale,
            y: item.y - 74 * item.scale - item.rt.hopHeight * item.scale,
            w: 56 * item.scale,
            h: 92 * item.scale,
          },
          target: { kind: 'player', player, isSelf: item.isSelf },
        });
      }
    }

    for (const item of items) {
      if (item.bubbleText === null) {
        continue;
      }
      const tailSide =
        item.x < this.geo.walkMinX + 95
          ? 'left'
          : item.x > this.geo.walkMaxX - 95
            ? 'right'
            : 'center';
      const bubbleY =
        item.y - (74 + item.rt.hopHeight) * item.scale;
      const accent =
        item.kind === 'npc' ? item.rt.npc.accentColor : item.rt.player.accentColor;

      drawSpeechBubble(
        ctx,
        item.x,
        Math.max(this.geo.plaque.y + this.geo.plaque.h + 44, bubbleY),
        item.bubbleText,
        this.theme,
        accent,
        {
          alpha: item.bubbleAlpha,
          tailSide,
          boilFrame,
          seed: item.kind === 'npc' ? item.rt.npc.seed : item.rt.player.seed,
          maxWidth: this.geo.isCompact ? 186 : 238,
        },
      );
    }
  }

  private drawFloorAtmosphereFront(ctx: CanvasRenderingContext2D): void {
    if (this.floorId !== 5) {
      return;
    }

    ctx.save();
    for (const mote of this.motes) {
      const mx =
        mote.x * this.width +
        Math.sin(this.elapsedSeconds * 1.1 + mote.phase) * mote.swayAmp;
      const my = mote.y * this.height;
      const twinkle = 0.55 + 0.45 * Math.sin(this.elapsedSeconds * 2.8 + mote.phase);

      ctx.fillStyle = hexToRgba(this.theme.gold, mote.alpha * twinkle);
      ctx.beginPath();
      ctx.arc(mx, my, mote.radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = hexToRgba('#FFFDF2', mote.alpha * twinkle * 0.8);
      ctx.beginPath();
      ctx.arc(mx - mote.radius * 0.25, my - mote.radius * 0.25, mote.radius * 0.42, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
