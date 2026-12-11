import {
  FLOORS,
  FLOOR_IDS,
  formatRoiPct,
  formatSignedUsd,
  formatUsd,
  type CritterMood,
  type FloorId,
  type NpcTrader,
  type OnlinePlayer,
  type TrendingPoolSummary,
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
  drawWashShape,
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
  readonly onLocalAction: (action: 'hop') => void;
  readonly onAmbientInteract?: (index: number) => void;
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

type AmbientPropKind = 'bell' | 'kettle' | 'boiler' | 'desk' | 'telescope' | 'pedestal';

interface AmbientHitRegion {
  readonly kind: AmbientPropKind;
  readonly index: number;
  readonly rect: Rect;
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

interface SteamWisp {
  readonly phase: number;
  readonly drift: number;
  readonly size: number;
  readonly speed: number;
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

interface SkylineBuilding {
  readonly normX: number;
  readonly widthRatio: number;
  readonly heightRatio: number;
  readonly hasSpire: boolean;
  readonly layer: 0 | 1;
  readonly seed: number;
}

type DepthLane = 0 | 1 | 2;

interface AvatarMotion {
  normX: number;
  targetNormX: number;
  facing: 1 | -1;
  lane: DepthLane;
  laneJitter: number;
  walkPhase: number;
  flapPhase: number;
  hopHeight: number;
  hopVel: number;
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
  dropHighlightTimer: number;
}

interface StageGeometry {
  readonly width: number;
  readonly height: number;
  readonly isCompact: boolean;
  readonly shaft: Rect;
  readonly roomLeft: number;
  readonly roomRight: number;
  readonly roomWidth: number;
  readonly deckY: number;
  readonly deckHeight: number;
  readonly walkMinX: number;
  readonly walkMaxX: number;
  readonly laneY: readonly [number, number, number];
  readonly plaque: Rect;
}

interface TickerEntry {
  readonly symbol: string;
  readonly changeText: string;
  readonly isUp: boolean;
  readonly volText: string;
}

const MAX_STAGE_NPCS = 10;
const NPC_SPEECH_DURATION_SEC = 5.4;
const FLOOR_TRANSITION_SEC = 0.62;
const LOCAL_MOVE_SPEED = 0.27;
const LOCAL_MOVE_THROTTLE_MS = 83;
const HOP_INITIAL_VEL = 235;
const HOP_GRAVITY = 780;
const LANE_SCALES: readonly [number, number, number] = [0.9, 0.99, 1.07] as const;

const FALLBACK_TICKER: readonly TickerEntry[] = [
  { symbol: '$SOL', changeText: '+4.8%', isUp: true, volText: 'VOL $48.2M' },
  { symbol: '$BONK', changeText: '+12.4%', isUp: true, volText: 'VOL $9.6M' },
  { symbol: '$WIF', changeText: '-2.1%', isUp: false, volText: 'VOL $6.4M' },
  { symbol: '$JUP', changeText: '+7.9%', isUp: true, volText: 'VOL $14.1M' },
  { symbol: '$POPCAT', changeText: '+18.6%', isUp: true, volText: 'VOL $5.3M' },
] as const;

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
    return 0.9;
  }
  if (realizedPnlUsd < 1_000) {
    return 0.94;
  }
  if (realizedPnlUsd < 10_000) {
    return 0.98;
  }
  if (realizedPnlUsd < 100_000) {
    return 1.03;
  }
  const extra = Math.min(
    0.06,
    Math.log10(Math.max(100_000, realizedPnlUsd) / 100_000) * 0.035,
  );
  return Number((1.04 + extra).toFixed(3));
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

function formatNpcSpeech(npc: NpcTrader): string {
  const cleanSym = npc.tokenSymbol.replace(/^\$/, '').trim();
  if (cleanSym.length > 0) {
    const pnl = formatSignedUsd(npc.realizedPnlUsd);
    if (npc.roiPct !== null && Number.isFinite(npc.roiPct)) {
      return `${pnl} on $${cleanSym} · ${formatRoiPct(npc.roiPct)} ROI`;
    }
    return `${pnl} on $${cleanSym} · ${npc.buys}B/${npc.sells}S`;
  }
  return npc.quote.trim();
}

function createMotion(normX: number, seed: number, lane: DepthLane): AvatarMotion {
  const rng = mulberry32(hashSeed(seed));
  return {
    normX,
    targetNormX: normX,
    facing: rng() > 0.5 ? 1 : -1,
    lane,
    laneJitter: (rng() - 0.5) * 8,
    walkPhase: rng() * Math.PI * 2,
    flapPhase: rng() * Math.PI * 2,
    hopHeight: 0,
    hopVel: 0,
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
  const shaftW = isCompact ? 68 : 96;
  const shaftX = isCompact ? 10 : 22;
  const deckHeight = clamp(height * 0.35, 184, 276);
  const deckY = height - deckHeight;
  const shaftTop = isCompact ? 126 : 112;
  const shaftH = deckY + 26 - shaftTop;
  const roomLeft = shaftX + shaftW;
  const roomRight = width - (isCompact ? 10 : 20);
  const roomWidth = Math.max(180, roomRight - roomLeft);
  const walkMinX = roomLeft + (isCompact ? 24 : 38);
  const walkMaxX = Math.max(walkMinX + 120, roomRight - (isCompact ? 20 : 34));

  const laneY: readonly [number, number, number] = [
    deckY + deckHeight * 0.24,
    deckY + deckHeight * 0.42,
    deckY + deckHeight * 0.59,
  ];

  const plaqueW = isCompact
    ? Math.min(width - shaftX - shaftW - 24, 272)
    : Math.min(width - shaftX - shaftW - 140, 396);
  const plaqueH = isCompact ? 50 : 56;
  const plaqueX = isCompact
    ? shaftX + shaftW + 12
    : Math.max(shaftX + shaftW + 24, width - plaqueW - 24);
  const plaqueY = isCompact ? 142 : 112;

  return {
    width,
    height,
    isCompact,
    shaft: { x: shaftX, y: shaftTop, w: shaftW, h: shaftH },
    roomLeft,
    roomRight,
    roomWidth,
    deckY,
    deckHeight,
    walkMinX,
    walkMaxX,
    laneY,
    plaque: { x: plaqueX, y: plaqueY, w: plaqueW, h: plaqueH },
  };
}

export class TowerStage {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly callbacks: StageCallbacks;

  private floorId: FloorId = 3;
  private theme: ThemePalette = getFloorTheme(3);
  private dialFloor = 3;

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

  private parallaxX = 0;
  private bellBounceTimer = 0;
  private kettlePulseTimer = 0;
  private boilerPulseTimer = 0;
  private deskPulseTimer = 0;
  private telescopePulseTimer = 0;
  private readonly pedestalPulseTimers: [number, number, number] = [0, 0, 0];

  private readonly npcsByFloor = new Map<FloorId, readonly NpcTrader[]>();
  private readonly crowdOffsetByFloor = new Map<FloorId, number>();
  private readonly npcRuntimes = new Map<string, NpcRuntime>();
  private readonly playerRuntimes = new Map<string, PlayerRuntime>();
  private lastPlayers: readonly OnlinePlayer[] = [];
  private selfSessionId: string | null = null;
  private trendingPools: readonly TrendingPoolSummary[] = [];

  private localKeys: { left: boolean; right: boolean } = { left: false, right: false };
  private localWasMoving = false;
  private lastLocalMoveEmitMs = 0;
  private lastLocalMoveAtMs = 0;

  private npcSpeechCooldown = 1.1;
  private npcSpeechCursor = 0;

  private hitRegions: HitRegion[] = [];
  private ambientHitRegions: AmbientHitRegion[] = [];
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
  private readonly steamWisps: SteamWisp[] = [];
  private readonly reeds: ReedProp[] = [];
  private readonly skyline: SkylineBuilding[] = [];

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
      this.dialFloor = floorId;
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

  public shuffleCrowd(): void {
    const npcs = this.npcsByFloor.get(this.floorId) ?? [];
    if (npcs.length <= MAX_STAGE_NPCS) {
      return;
    }
    const prev = this.crowdOffsetByFloor.get(this.floorId) ?? 0;
    const next = (prev + MAX_STAGE_NPCS) % npcs.length;
    this.crowdOffsetByFloor.set(this.floorId, next);
    this.npcRuntimes.clear();
    this.rebuildNpcRuntimes(npcs);
    for (const rt of this.npcRuntimes.values()) {
      rt.hopVel = HOP_INITIAL_VEL * 0.65;
    }
    this.clearHover();
  }

  public setTrendingPools(pools: readonly TrendingPoolSummary[]): void {
    this.trendingPools = pools;
  }

  public setPlayers(
    players: readonly OnlinePlayer[],
    selfSessionId: string | null,
  ): void {
    this.lastPlayers = players;
    this.selfSessionId = selfSessionId;
    this.reconcilePlayerRuntimes(players, selfSessionId);
  }

  public triggerRemoteAction(sessionId: string, action: 'hop'): void {
    const runtime = this.playerRuntimes.get(sessionId);
    if (runtime === undefined) {
      return;
    }
    this.applyHop(runtime, action);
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
      this.applyHop(self, 'hop');
    }
    this.callbacks.onLocalAction('hop');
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

  private reconcilePlayerRuntimes(
    players: readonly OnlinePlayer[],
    selfSessionId: string | null,
  ): void {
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
        const lane: DepthLane = isSelf ? 1 : ((hashSeed(player.sessionId) % 3) as DepthLane);
        const motion = createMotion(clampedX, player.seed, lane);
        motion.facing = player.facing;
        motion.laneJitter = isSelf ? 8 : ((hashSeed(player.sessionId) % 13) - 6);

        const runtime: PlayerRuntime = {
          ...motion,
          player,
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
      }
    }

    for (const id of [...this.playerRuntimes.keys()]) {
      if (!visibleIds.has(id)) {
        this.playerRuntimes.delete(id);
      }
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
    runtime.moodOverride = 'celebrate';
    runtime.moodOverrideTimer = 1.6;
    runtime.dropHighlightTimer = 1.2;
  }

  private applyHop(motion: AvatarMotion, _action: 'hop'): void {
    if (motion.hopHeight <= 2) {
      motion.hopVel = HOP_INITIAL_VEL;
    } else {
      motion.hopVel = Math.max(motion.hopVel, HOP_INITIAL_VEL * 0.72);
    }
    motion.moodOverride = 'happy';
    motion.moodOverrideTimer = 0.75;
  }

  private initAmbientProps(): void {
    const rng = mulberry32(hashSeed('blepblep-tower-stage-v2'));

    for (let i = 0; i < 7; i += 1) {
      this.clouds.push({
        x: (i / 7) * 1.2,
        yRatio: 0.14 + (i % 3) * 0.12 + rng() * 0.05,
        width: 84 + rng() * 64,
        height: 28 + rng() * 18,
        speed: 0.007 + rng() * 0.01,
        alpha: 0.54 + rng() * 0.28,
      });
    }

    for (let i = 0; i < 42; i += 1) {
      this.rain.push({
        x: rng(),
        y: rng(),
        length: 10 + rng() * 14,
        speed: 0.58 + rng() * 0.34,
        alpha: 0.22 + rng() * 0.24,
      });
    }

    for (let i = 0; i < 32; i += 1) {
      this.motes.push({
        x: rng(),
        y: rng(),
        speedY: 0.024 + rng() * 0.032,
        swayAmp: 6 + rng() * 14,
        phase: rng() * Math.PI * 2,
        radius: 1.5 + rng() * 2.3,
        alpha: 0.35 + rng() * 0.45,
      });
    }

    for (let i = 0; i < 6; i += 1) {
      this.steamWisps.push({
        phase: (i / 6) * Math.PI * 2,
        drift: (rng() - 0.5) * 12,
        size: 5 + rng() * 4.5,
        speed: 0.34 + rng() * 0.2,
      });
    }

    const leftOffsets = [14, 28, 42, 56];
    const rightOffsets = [16, 30, 46, 62];
    let idx = 0;
    for (const off of leftOffsets) {
      this.reeds.push({
        index: idx,
        side: 'left',
        offset: off,
        height: 46 + (idx % 3) * 12,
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
        height: 48 + (idx % 3) * 11,
        seed: 510 + idx * 19,
        bend: 0,
        bendVel: 0,
        pluckCooldown: 0,
      });
      idx += 1;
    }

    for (let i = 0; i < 18; i += 1) {
      const layer: 0 | 1 = i < 10 ? 0 : 1;
      this.skyline.push({
        normX: (i % 10) * 0.105 + rng() * 0.04,
        widthRatio: layer === 0 ? 0.055 + rng() * 0.045 : 0.045 + rng() * 0.04,
        heightRatio: layer === 0 ? 0.16 + rng() * 0.24 : 0.11 + rng() * 0.17,
        hasSpire: rng() > 0.62,
        layer,
        seed: 900 + i * 31,
      });
    }
  }

  private rebuildNpcRuntimes(npcs: readonly NpcTrader[]): void {
    const visibleNpcs: NpcTrader[] = [];
    if (npcs.length <= MAX_STAGE_NPCS) {
      visibleNpcs.push(...npcs);
    } else {
      const offset = (this.crowdOffsetByFloor.get(this.floorId) ?? 0) % npcs.length;
      for (let i = 0; i < MAX_STAGE_NPCS; i += 1) {
        const npc = npcs[(offset + i) % npcs.length];
        if (npc) {
          visibleNpcs.push(npc);
        }
      }
    }
    const keepWallets = new Set<string>();
    const count = Math.max(1, visibleNpcs.length);

    for (let i = 0; i < visibleNpcs.length; i += 1) {
      const npc = visibleNpcs[i]!;
      keepWallets.add(npc.wallet);
      const existing = this.npcRuntimes.get(npc.wallet);
      if (existing !== undefined) {
        existing.npc = npc;
        continue;
      }

      const rng = mulberry32(hashSeed(npc.seed ^ 0x5bf03635));
      const slotCenter = (i + 0.5) / count;
      const jitter = (rng() - 0.5) * (0.48 / count);
      const startNormX = clamp(0.06 + slotCenter * 0.88 + jitter, 0.06, 0.94);
      const lane = (i % 3) as DepthLane;
      const motion = createMotion(startNormX, npc.seed, lane);

      this.npcRuntimes.set(npc.wallet, {
        ...motion,
        npc,
        pauseTimer: 0.8 + rng() * 3.2,
        wanderSpeed: 0.036 + rng() * 0.026,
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
          this.applyHop(npcRt, 'hop');
        }
      } else {
        const playerRt = this.playerRuntimes.get(hit.target.player.sessionId);
        if (playerRt !== undefined) {
          this.applyHop(playerRt, 'hop');
        }
      }
      this.callbacks.onSelect(hit.target);
      return;
    }

    const ambientHit = this.hitTestAmbient(px, py);
    if (ambientHit !== null) {
      this.triggerAmbientProp(ambientHit);
      return;
    }

    if (this.floorId === 2) {
      this.brushReedsAt(px, py, true);
    }
  };

  private triggerAmbientProp(hit: AmbientHitRegion): void {
    switch (hit.kind) {
      case 'bell':
        this.bellBounceTimer = 0.85;
        break;
      case 'kettle':
        this.kettlePulseTimer = 1.1;
        break;
      case 'boiler':
        this.boilerPulseTimer = 1.0;
        break;
      case 'desk':
        this.deskPulseTimer = 0.9;
        break;
      case 'telescope':
        this.telescopePulseTimer = 0.95;
        break;
      case 'pedestal': {
        const slot = clamp(hit.index - 5, 0, 2);
        this.pedestalPulseTimers[slot] = 1.0;
        break;
      }
    }
    this.callbacks.onAmbientInteract?.(hit.index);
  }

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

  private hitTestAmbient(x: number, y: number): AmbientHitRegion | null {
    for (let i = this.ambientHitRegions.length - 1; i >= 0; i -= 1) {
      const region = this.ambientHitRegions[i]!;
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

    const overAmbient =
      this.hitTestAmbient(this.pointerX, this.pointerY) !== null ||
      (this.floorId === 2 && this.findReedAt(this.pointerX, this.pointerY) !== null);
    this.canvas.style.cursor = overAmbient ? 'pointer' : 'default';
    if (this.hoveredKey !== null) {
      this.hoveredKey = null;
      this.hoveredTarget = null;
      this.callbacks.onHover(null, this.pointerClientX, this.pointerClientY);
    }
  }

  private reedBasePosition(reed: ReedProp): Point {
    const baseY = this.geo.deckY - 18;
    if (reed.side === 'left') {
      return { x: this.geo.roomLeft + reed.offset, y: baseY };
    }
    return { x: this.geo.roomRight - reed.offset, y: baseY };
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
      this.callbacks.onAmbientInteract?.(reed.index);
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

    this.dialFloor += (this.floorId - this.dialFloor) * Math.min(1, dt * 7.5);

    const selfRt = this.getSelfRuntime();
    let targetParallax = 0;
    if (this.pointerInside && this.width > 0) {
      targetParallax = (this.pointerX / this.width - 0.5) * 2;
    } else if (selfRt !== null) {
      targetParallax = (selfRt.normX - 0.5) * 1.4;
    }
    this.parallaxX += (clamp(targetParallax, -1, 1) - this.parallaxX) * Math.min(1, dt * 3.6);

    if (this.bellBounceTimer > 0) {
      this.bellBounceTimer = Math.max(0, this.bellBounceTimer - dt);
    }
    if (this.kettlePulseTimer > 0) {
      this.kettlePulseTimer = Math.max(0, this.kettlePulseTimer - dt);
    }
    if (this.boilerPulseTimer > 0) {
      this.boilerPulseTimer = Math.max(0, this.boilerPulseTimer - dt);
    }
    if (this.deskPulseTimer > 0) {
      this.deskPulseTimer = Math.max(0, this.deskPulseTimer - dt);
    }
    if (this.telescopePulseTimer > 0) {
      this.telescopePulseTimer = Math.max(0, this.telescopePulseTimer - dt);
    }
    for (let i = 0; i < 3; i += 1) {
      const current = this.pedestalPulseTimers[i] ?? 0;
      if (current > 0) {
        this.pedestalPulseTimers[i] = Math.max(0, current - dt);
      }
    }

    for (const cloud of this.clouds) {
      cloud.x += cloud.speed * dt;
      if (cloud.x > 1.24) {
        cloud.x = -0.24;
      }
    }

    if (this.floorId === 1) {
      for (const drop of this.rain) {
        drop.x -= drop.speed * 0.16 * dt;
        drop.y += drop.speed * dt;
        if (drop.y > 1.05 || drop.x < -0.05) {
          drop.y = -0.08;
          drop.x = (drop.x + 1.18) % 1.12;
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
        motion.blinkTimer =
          2.4 +
          (hashSeed(Math.round(this.elapsedSeconds * 1000) ^ Math.round(motion.normX * 999)) %
            35) /
            10;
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
        rt.normX = clamp(rt.normX + step, 0.05, 0.95);
        rt.facing = diff >= 0 ? 1 : -1;
        vxNorm = step / dt;
      } else {
        rt.pauseTimer -= dt;
        if (rt.pauseTimer <= 0) {
          const rng = mulberry32(
            hashSeed(rt.npc.seed ^ Math.round(this.elapsedSeconds * 97)),
          );
          const roll = rng();
          if (roll < 0.18 && this.floorId >= 2) {
            this.applyHop(rt, 'hop');
            rt.pauseTimer = 1.9 + rng() * 2.6;
          } else {
            const delta = (rng() - 0.5) * 0.28;
            rt.targetNormX = clamp(rt.normX + delta, 0.06, 0.94);
            rt.pauseTimer = 2.4 + rng() * 4.0;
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
          this.npcSpeechCooldown = targetMaxSpeakers === 2 ? 3.2 : 4.2;
        } else {
          this.npcSpeechCooldown = 1.6;
        }
      }
    }
  }

  private pickNextNpcSpeaker(list: readonly NpcRuntime[]): NpcRuntime | null {
    const active = list.filter((rt) => rt.speechTimer > 0);
    for (let attempt = 0; attempt < list.length; attempt += 1) {
      const idx = (this.npcSpeechCursor + attempt) % list.length;
      const candidate = list[idx]!;
      const text = formatNpcSpeech(candidate.npc);
      if (candidate.speechTimer > 0 || text.length === 0) {
        continue;
      }
      const tooCloseToSpeaker = active.some(
        (other) => Math.abs(other.normX - candidate.normX) < 0.3,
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

  private laneToStageY(lane: DepthLane, jitter: number): number {
    return this.geo.laneY[lane] + jitter;
  }

  private render(): void {
    const ctx = this.ctx;
    const boilFrame = getBoilFrame(this.elapsedSeconds, 7);

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this.drawPaperBase(ctx);

    let slideY = 0;
    if (this.transitionDir !== null && this.transitionProgress < 1) {
      const eased = easeOutCubic(this.transitionProgress);
      const travel = this.height * 0.2;
      slideY = this.transitionDir === 'up' ? -(1 - eased) * travel : (1 - eased) * travel;
    }

    ctx.save();
    ctx.translate(0, slideY);

    this.ambientHitRegions = [];
    this.hitRegions = [];

    this.drawFloorArchitecture(ctx, boilFrame);
    this.drawPerspectiveFloor(ctx, boilFrame);
    this.drawMidgroundProps(ctx, boilFrame);
    this.drawElevatorCar(ctx, boilFrame);
    this.drawFloorPlaque(ctx, boilFrame);
    this.drawAvatarsAndBubbles(ctx, boilFrame);
    this.drawForegroundAtmosphere(ctx);

    ctx.restore();
    ctx.restore();

    if (this.pointerInside) {
      this.updateHoverFromPointer(false);
    }
  }

  private drawPaperBase(ctx: CanvasRenderingContext2D): void {
    const pattern = createPaperPattern(ctx, this.theme);
    if (pattern !== null) {
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, this.width, this.height);
    } else {
      ctx.fillStyle = this.theme.bg;
      ctx.fillRect(0, 0, this.width, this.height);
    }
  }

  private drawExteriorClouds(
    ctx: CanvasRenderingContext2D,
    clipX: number,
    clipY: number,
    clipW: number,
    clipH: number,
    alphaScale: number,
  ): void {
    const farShift = this.parallaxX * -12;
    for (const cloud of this.clouds) {
      const cx = clipX + cloud.x * clipW + farShift;
      const cy = clipY + cloud.yRatio * clipH;
      drawPastelCloud(
        ctx,
        cx,
        cy,
        cloud.width,
        cloud.height,
        this.theme,
        cloud.alpha * alphaScale,
      );
    }
  }

  private drawFloorArchitecture(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    if (this.floorId === 1) {
      this.drawBasementArchitecture(ctx, boilFrame);
    } else if (this.floorId === 2) {
      this.drawLobbyArchitecture(ctx, boilFrame);
    } else if (this.floorId === 3) {
      this.drawTradingArchitecture(ctx, boilFrame);
    } else if (this.floorId === 4) {
      this.drawSkyDeckArchitecture(ctx, boilFrame);
    } else {
      this.drawPenthouseArchitecture(ctx, boilFrame);
    }
  }

  private drawBasementArchitecture(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    const { width, deckY, roomLeft, roomWidth, isCompact } = this.geo;
    const arch = this.theme.arch;
    const wallShift = this.parallaxX * -4;

    const wallGrad = ctx.createLinearGradient(0, 0, 0, deckY);
    wallGrad.addColorStop(0, arch.wallBottom);
    wallGrad.addColorStop(0.55, arch.wallTop);
    wallGrad.addColorStop(1, arch.wainscot);
    ctx.fillStyle = wallGrad;
    ctx.fillRect(0, 0, width, deckY);

    ctx.save();
    ctx.translate(wallShift, 0);

    const brickH = 22;
    const brickW = 54;
    ctx.strokeStyle = hexToRgba(arch.trim, 0.24);
    ctx.lineWidth = 1;
    for (let row = 0; row * brickH < deckY; row += 1) {
      const y = row * brickH;
      ctx.beginPath();
      ctx.moveTo(-24, y);
      ctx.lineTo(width + 24, y);
      ctx.stroke();
      const offset = (row % 2) * (brickW * 0.5);
      for (let x = -24 + offset; x < width + 24; x += brickW) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, Math.min(deckY, y + brickH));
        ctx.stroke();
      }
    }

    const archCount = isCompact ? 3 : 4;
    const bayW = roomWidth / archCount;
    const archSpringY = deckY * 0.34;
    for (let i = 0; i < archCount; i += 1) {
      const bx = roomLeft + i * bayW;
      const cx = bx + bayW * 0.5;
      const rx = bayW * 0.44;
      const ry = Math.min(92, deckY * 0.25);

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cx - rx, deckY);
      ctx.lineTo(cx - rx, archSpringY);
      ctx.ellipse(cx, archSpringY, rx, ry, 0, Math.PI, 0);
      ctx.lineTo(cx + rx, deckY);
      ctx.closePath();
      ctx.fillStyle = hexToRgba(arch.trim, 0.14);
      ctx.fill();
      ctx.strokeStyle = hexToRgba(this.theme.inkSoft, 0.48);
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      const grateW = Math.min(bayW * 0.64, 152);
      const grateH = isCompact ? 40 : 48;
      const grateX = cx - grateW * 0.5;
      const grateY = Math.max(106, archSpringY - ry * 0.35);

      if (grateX + grateW < this.geo.plaque.x - 10 || grateY > this.geo.plaque.y + this.geo.plaque.h + 4) {
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(grateX, grateY, grateW, grateH, 6);
        ctx.clip();

        const skyGrad = ctx.createLinearGradient(0, grateY, 0, grateY + grateH);
        skyGrad.addColorStop(0, arch.skyTop);
        skyGrad.addColorStop(1, arch.skyBottom);
        ctx.fillStyle = skyGrad;
        ctx.fillRect(grateX, grateY, grateW, grateH);

        this.drawExteriorClouds(ctx, grateX - 20, grateY - 8, grateW + 40, grateH + 24, 0.72);

        ctx.strokeStyle = hexToRgba(this.theme.surface, 0.55);
        ctx.lineWidth = 1.2;
        for (const drop of this.rain) {
          const rxp = grateX + drop.x * grateW;
          const ryp = grateY + drop.y * grateH;
          ctx.beginPath();
          ctx.moveTo(rxp, ryp);
          ctx.lineTo(rxp - drop.length * 0.24, ryp + drop.length * 0.7);
          ctx.stroke();
        }
        ctx.restore();

        drawInkRoundedRect(ctx, grateX, grateY, grateW, grateH, 6, {
          strokeStyle: this.theme.ink,
          lineWidth: 2,
          wobble: 0.6,
          seed: 110 + i * 17,
          boilFrame,
        });

        ctx.strokeStyle = this.theme.inkSoft;
        ctx.lineWidth = 1.6;
        const bars = 5;
        for (let b = 1; b < bars; b += 1) {
          const barX = grateX + (grateW / bars) * b;
          ctx.beginPath();
          ctx.moveTo(barX, grateY + 1);
          ctx.lineTo(barX, grateY + grateH - 1);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.moveTo(grateX + 1, grateY + grateH * 0.5);
        ctx.lineTo(grateX + grateW - 1, grateY + grateH * 0.5);
        ctx.stroke();
      }
    }

    for (let i = 0; i <= archCount; i += 1) {
      const px = roomLeft + i * bayW;
      drawInkPath(
        ctx,
        [
          { x: px, y: 0 },
          { x: px, y: deckY },
        ],
        {
          strokeStyle: hexToRgba(this.theme.inkSoft, 0.6),
          lineWidth: 3.2,
          wobble: 0.7,
          seed: 130 + i * 11,
          boilFrame,
        },
      );
      if (i < archCount) {
        const nextX = roomLeft + (i + 1) * bayW;
        const midX = (px + nextX) * 0.5;
        ctx.save();
        ctx.strokeStyle = hexToRgba(arch.trim, 0.58);
        ctx.lineWidth = 3.6;
        ctx.beginPath();
        ctx.moveTo(px, archSpringY * 0.72);
        ctx.quadraticCurveTo(midX, 18, nextX, archSpringY * 0.72);
        ctx.stroke();
        ctx.strokeStyle = hexToRgba(this.theme.ink, 0.42);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(px, archSpringY * 0.72 + 4);
        ctx.quadraticCurveTo(midX, 24, nextX, archSpringY * 0.72 + 4);
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.fillStyle = hexToRgba(arch.wainscot, 0.86);
    ctx.fillRect(-20, deckY - 46, width + 40, 46);
    drawInkPath(
      ctx,
      [
        { x: -20, y: deckY - 46 },
        { x: width + 20, y: deckY - 46 },
      ],
      {
        strokeStyle: this.theme.inkSoft,
        lineWidth: 2,
        wobble: 0.65,
        seed: 145,
        boilFrame,
      },
    );

    ctx.restore();

    const bulbCount = isCompact ? 3 : 4;
    for (let i = 0; i < bulbCount; i += 1) {
      const t = (i + 0.5) / bulbCount;
      const bx = roomLeft + roomWidth * t;
      const cordLen = (isCompact ? 96 : 114) + (i % 2) * 18;
      const sway = Math.sin(this.elapsedSeconds * 1.15 + i * 1.9) * 4.5;
      const lx = bx + sway;
      const ly = cordLen;
      if (lx > this.geo.plaque.x - 16 && ly < this.geo.plaque.y + this.geo.plaque.h + 18) {
        continue;
      }

      drawInkPath(
        ctx,
        [
          { x: bx, y: 0 },
          { x: bx + sway * 0.45, y: cordLen * 0.55 },
          { x: lx, y: ly - 6 },
        ],
        {
          strokeStyle: this.theme.inkSoft,
          lineWidth: 1.5,
          wobble: 0.4,
          doublePass: false,
          seed: 160 + i * 13,
          boilFrame,
        },
      );

      const flicker = 0.88 + Math.sin(this.elapsedSeconds * 3.4 + i * 2.1) * 0.1;
      const halo = ctx.createRadialGradient(lx, ly + 8, 2, lx, ly + 8, 68 * flicker);
      halo.addColorStop(0, hexToRgba(arch.glowColor, 0.52 * flicker));
      halo.addColorStop(0.45, hexToRgba(arch.glowColor, 0.18 * flicker));
      halo.addColorStop(1, hexToRgba(arch.glowColor, 0));
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(lx, ly + 8, 68 * flicker, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = arch.brass;
      ctx.strokeStyle = this.theme.ink;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.roundRect(lx - 4.5, ly - 7, 9, 7, 2);
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.ellipse(lx, ly + 6, 7.2, 9.5, 0, 0, Math.PI * 2);
      ctx.fillStyle = hexToRgba(arch.glowColor, 0.92);
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(lx - 2, ly + 2);
      ctx.lineTo(lx, ly + 8);
      ctx.lineTo(lx + 2, ly + 2);
      ctx.strokeStyle = '#FFFDF0';
      ctx.lineWidth = 1.3;
      ctx.stroke();
    }
  }

  private drawLobbyArchitecture(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    const { width, deckY, roomLeft, roomWidth, isCompact } = this.geo;
    const arch = this.theme.arch;
    const wallShift = this.parallaxX * -4;

    const wallGrad = ctx.createLinearGradient(0, 0, 0, deckY);
    wallGrad.addColorStop(0, arch.wallTop);
    wallGrad.addColorStop(1, arch.wallBottom);
    ctx.fillStyle = wallGrad;
    ctx.fillRect(0, 0, width, deckY);

    ctx.save();
    ctx.translate(wallShift, 0);

    const bayCount = isCompact ? 3 : 5;
    const bayW = roomWidth / bayCount;
    const sillY = deckY - 56;
    const archTopY = Math.max(76, deckY * 0.14);
    const springY = archTopY + Math.min(68, bayW * 0.44);

    for (let i = 0; i < bayCount; i += 1) {
      const bx = roomLeft + i * bayW;
      const cx = bx + bayW * 0.5;
      const halfW = bayW * 0.41;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cx - halfW, sillY);
      ctx.lineTo(cx - halfW, springY);
      ctx.ellipse(cx, springY, halfW, springY - archTopY, 0, Math.PI, 0);
      ctx.lineTo(cx + halfW, sillY);
      ctx.closePath();
      ctx.clip();

      const skyGrad = ctx.createLinearGradient(0, archTopY, 0, sillY);
      skyGrad.addColorStop(0, arch.skyTop);
      skyGrad.addColorStop(0.75, arch.skyBottom);
      skyGrad.addColorStop(1, '#F9FEFA');
      ctx.fillStyle = skyGrad;
      ctx.fillRect(cx - halfW - 4, archTopY - 4, halfW * 2 + 8, sillY - archTopY + 8);

      this.drawExteriorClouds(ctx, cx - halfW - 20, archTopY, halfW * 2 + 40, sillY - archTopY, 0.85);

      ctx.beginPath();
      ctx.moveTo(cx - halfW - 8, sillY);
      ctx.quadraticCurveTo(cx, sillY - 26, cx + halfW + 8, sillY - 6);
      ctx.lineTo(cx + halfW + 8, sillY + 4);
      ctx.lineTo(cx - halfW - 8, sillY + 4);
      ctx.closePath();
      ctx.fillStyle = hexToRgba(this.theme.verdigris, 0.25);
      ctx.fill();

      ctx.strokeStyle = hexToRgba(arch.trim, 0.52);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(cx, archTopY);
      ctx.lineTo(cx, sillY);
      ctx.moveTo(cx - halfW, springY);
      ctx.lineTo(cx + halfW, springY);
      ctx.moveTo(cx - halfW, (springY + sillY) * 0.5);
      ctx.lineTo(cx + halfW, (springY + sillY) * 0.5);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, springY - (springY - archTopY) * 0.42, halfW * 0.28, 0, Math.PI * 2);
      ctx.stroke();

      ctx.restore();

      ctx.beginPath();
      ctx.moveTo(cx - halfW, sillY);
      ctx.lineTo(cx - halfW, springY);
      ctx.ellipse(cx, springY, halfW, springY - archTopY, 0, Math.PI, 0);
      ctx.lineTo(cx + halfW, sillY);
      ctx.closePath();
      ctx.strokeStyle = arch.trim;
      ctx.lineWidth = 2.4;
      ctx.stroke();
    }

    ctx.fillStyle = arch.wainscot;
    ctx.fillRect(-20, sillY, width + 40, deckY - sillY);
    drawInkPath(
      ctx,
      [
        { x: -20, y: sillY },
        { x: width + 20, y: sillY },
      ],
      {
        strokeStyle: this.theme.inkSoft,
        lineWidth: 2,
        wobble: 0.6,
        seed: 215,
        boilFrame,
      },
    );

    const panelW = isCompact ? 56 : 74;
    ctx.strokeStyle = hexToRgba(arch.trim, 0.42);
    ctx.lineWidth = 1.3;
    for (let x = roomLeft + 14; x < width - 24; x += panelW + 12) {
      ctx.strokeRect(x, sillY + 9, panelW, deckY - sillY - 18);
    }

    ctx.restore();

    const globeCount = isCompact ? 2 : 3;
    for (let i = 0; i < globeCount; i += 1) {
      const gx = roomLeft + roomWidth * ((i + 0.5) / globeCount);
      const gy = isCompact ? 116 : 104;
      if (gx > this.geo.plaque.x - 16 && gy < this.geo.plaque.y + this.geo.plaque.h + 14) {
        continue;
      }
      ctx.strokeStyle = arch.brass;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, gy - 10);
      ctx.stroke();

      const glow = ctx.createRadialGradient(gx, gy, 2, gx, gy, 34);
      glow.addColorStop(0, hexToRgba(arch.glowColor, 0.55));
      glow.addColorStop(1, hexToRgba(arch.glowColor, 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(gx, gy, 34, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(gx, gy, 10, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFDF5';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = this.theme.inkSoft;
      ctx.stroke();

      ctx.fillStyle = arch.brass;
      ctx.fillRect(gx - 5, gy - 12, 10, 3.5);
    }
  }

  private drawTradingArchitecture(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    const { width, deckY, roomLeft, roomRight, roomWidth, isCompact } = this.geo;
    const arch = this.theme.arch;
    const wallShift = this.parallaxX * -4;

    const wallGrad = ctx.createLinearGradient(0, 0, 0, deckY);
    wallGrad.addColorStop(0, arch.wallTop);
    wallGrad.addColorStop(1, arch.wallBottom);
    ctx.fillStyle = wallGrad;
    ctx.fillRect(0, 0, width, deckY);

    ctx.save();
    ctx.translate(wallShift, 0);

    const winCount = isCompact ? 3 : 4;
    const bayW = roomWidth / winCount;
    const sillY = deckY - 64;
    const topY = Math.max(76, deckY * 0.12);
    const springY = topY + 46;

    for (let i = 0; i < winCount; i += 1) {
      const bx = roomLeft + i * bayW;
      const cx = bx + bayW * 0.5;
      const hw = bayW * 0.42;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cx - hw, sillY);
      ctx.lineTo(cx - hw, springY);
      ctx.ellipse(cx, springY, hw, springY - topY, 0, Math.PI, 0);
      ctx.lineTo(cx + hw, sillY);
      ctx.closePath();
      ctx.clip();

      const skyGrad = ctx.createLinearGradient(0, topY, 0, sillY);
      skyGrad.addColorStop(0, arch.skyTop);
      skyGrad.addColorStop(1, arch.skyBottom);
      ctx.fillStyle = skyGrad;
      ctx.fillRect(cx - hw - 4, topY - 4, hw * 2 + 8, sillY - topY + 8);

      this.drawExteriorClouds(ctx, cx - hw - 16, topY, hw * 2 + 32, sillY - topY, 0.72);

      ctx.strokeStyle = hexToRgba(arch.trim, 0.42);
      ctx.lineWidth = 1.3;
      for (let c = -1; c <= 1; c += 1) {
        const mx = cx + c * (hw * 0.5);
        ctx.beginPath();
        ctx.moveTo(mx, topY);
        ctx.lineTo(mx, sillY);
        ctx.stroke();
      }
      for (let r = 1; r <= 3; r += 1) {
        const my = springY + ((sillY - springY) * r) / 4;
        ctx.beginPath();
        ctx.moveTo(cx - hw, my);
        ctx.lineTo(cx + hw, my);
        ctx.stroke();
      }
      ctx.restore();

      ctx.beginPath();
      ctx.moveTo(cx - hw, sillY);
      ctx.lineTo(cx - hw, springY);
      ctx.ellipse(cx, springY, hw, springY - topY, 0, Math.PI, 0);
      ctx.lineTo(cx + hw, sillY);
      ctx.closePath();
      ctx.strokeStyle = arch.trim;
      ctx.lineWidth = 2.4;
      ctx.stroke();
    }

    const trussY = Math.max(82, deckY * 0.17);
    ctx.strokeStyle = hexToRgba(arch.trim, 0.62);
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-20, trussY);
    ctx.lineTo(width + 20, trussY);
    ctx.moveTo(-20, trussY + 18);
    ctx.lineTo(width + 20, trussY + 18);
    ctx.stroke();

    const trussStep = 36;
    ctx.lineWidth = 1.4;
    for (let x = -20; x < width + 20; x += trussStep) {
      ctx.beginPath();
      ctx.moveTo(x, trussY);
      ctx.lineTo(x + trussStep * 0.5, trussY + 18);
      ctx.lineTo(x + trussStep, trussY);
      ctx.stroke();
    }

    ctx.fillStyle = arch.wainscot;
    ctx.fillRect(-20, sillY, width + 40, deckY - sillY);
    drawInkPath(
      ctx,
      [
        { x: -20, y: sillY },
        { x: width + 20, y: sillY },
      ],
      {
        strokeStyle: this.theme.inkSoft,
        lineWidth: 2,
        wobble: 0.55,
        seed: 311,
        boilFrame,
      },
    );

    ctx.restore();

    if (!isCompact) {
      const mqW = 128;
      const mqH = 26;
      const mqY = trussY + 26;
      const leftMqX = roomLeft + 18;
      const rightMqX = roomRight - mqW - 18;
      for (const [mx, label, dot] of [
        [leftMqX, 'EXCHANGE PIT', this.theme.verdigris],
        [rightMqX, '24H FLOW', this.theme.gold],
      ] as const) {
        if (mx + mqW > this.geo.plaque.x - 10 && mqY < this.geo.plaque.y + this.geo.plaque.h + 10) {
          continue;
        }
        ctx.strokeStyle = arch.trim;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(mx + 18, trussY + 18);
        ctx.lineTo(mx + 18, mqY);
        ctx.moveTo(mx + mqW - 18, trussY + 18);
        ctx.lineTo(mx + mqW - 18, mqY);
        ctx.stroke();

        drawInkRoundedRect(ctx, mx, mqY, mqW, mqH, 5, {
          fillStyle: '#23324D',
          strokeStyle: this.theme.ink,
          lineWidth: 1.6,
          seed: 321 + Math.round(mx),
          boilFrame,
        });
        drawStenciledTag(ctx, mx + mqW * 0.5, mqY + mqH * 0.5, label, this.theme, {
          align: 'center',
          fontSize: 8.5,
          paddingX: 5,
          paddingY: 2,
          bgColor: 'rgba(255,255,255,0.08)',
          textColor: '#F4F8FF',
          borderColor: hexToRgba(this.theme.cobalt, 0.65),
          dotColor: dot,
        });
      }
    }

    this.drawLiveTickerRibbon(ctx, roomLeft + 10, roomRight - 10, boilFrame);
  }

  private buildTickerEntries(): readonly TickerEntry[] {
    if (this.trendingPools.length === 0) {
      return FALLBACK_TICKER;
    }
    return this.trendingPools.slice(0, 10).map((pool) => {
      const sym = pool.symbol.startsWith('$') ? pool.symbol : `$${pool.symbol}`;
      const pct = Number.isFinite(pool.priceChange24hPct) ? pool.priceChange24hPct : 0;
      const sign = pct >= 0 ? '+' : '';
      return {
        symbol: sym.toUpperCase(),
        changeText: `${sign}${pct.toFixed(1)}%`,
        isUp: pct >= 0,
        volText: `VOL ${formatUsd(pool.volume24hUsd)}`,
      };
    });
  }

  private drawLiveTickerRibbon(
    ctx: CanvasRenderingContext2D,
    leftX: number,
    rightX: number,
    boilFrame: BoilFrame,
  ): void {
    const ribbonW = Math.max(180, rightX - leftX);
    const ribbonH = this.geo.isCompact ? 28 : 32;
    const minBelowPlaque = this.geo.plaque.y + this.geo.plaque.h + 10;
    const preferredY = this.geo.deckY * 0.43;
    const ribbonY = Math.min(this.geo.deckY - 106, Math.max(minBelowPlaque, preferredY));
    if (ribbonY + ribbonH > this.geo.deckY - 46) {
      return;
    }

    drawInkRoundedRect(ctx, leftX, ribbonY, ribbonW, ribbonH, 6, {
      fillStyle: '#1D2944',
      strokeStyle: this.theme.ink,
      lineWidth: 2,
      washColor: this.theme.cobalt,
      washAlpha: 0.25,
      theme: this.theme,
      seed: 333,
      boilFrame,
    });

    drawDitherRect(
      ctx,
      leftX + 3,
      ribbonY + 3,
      ribbonW - 6,
      ribbonH - 6,
      'rgba(76, 124, 240, 0.16)',
      0.16,
    );

    const badgeW = this.geo.isCompact ? 62 : 96;
    ctx.save();
    ctx.fillStyle = this.theme.cobalt;
    ctx.beginPath();
    ctx.roundRect(leftX + 4, ribbonY + 4, badgeW, ribbonH - 8, 4);
    ctx.fill();
    ctx.font = `700 ${this.geo.isCompact ? 8.5 : 9.5}px ${MONO_FONT}`;
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      this.geo.isCompact ? 'LIVE' : 'COINGECKO LIVE',
      leftX + 4 + badgeW * 0.5,
      ribbonY + ribbonH * 0.5 + 0.5,
    );
    ctx.restore();

    const clipX = leftX + badgeW + 10;
    const clipW = Math.max(40, ribbonW - badgeW - 16);
    const entries = this.buildTickerEntries();
    const fontSize = this.geo.isCompact ? 10 : 11.5;

    ctx.save();
    ctx.beginPath();
    ctx.rect(clipX, ribbonY + 2, clipW, ribbonH - 4);
    ctx.clip();

    ctx.font = `700 ${fontSize}px ${MONO_FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    const measured = entries.map((entry) => {
      const symW = ctx.measureText(entry.symbol).width;
      const chgW = ctx.measureText(entry.changeText).width;
      const volW = ctx.measureText(entry.volText).width;
      const totalW = symW + 8 + chgW + 10 + volW + 26;
      return { entry, symW, chgW, totalW };
    });

    const tapeWidth = Math.max(
      120,
      measured.reduce((sum, item) => sum + item.totalW, 0),
    );
    const scrollPx = (this.elapsedSeconds * 44) % tapeWidth;
    const midY = ribbonY + ribbonH * 0.5 + 0.5;

    for (let copy = 0; copy < 3; copy += 1) {
      let cursorX = clipX - scrollPx + copy * tapeWidth;
      if (cursorX > clipX + clipW + 20) {
        break;
      }
      for (const item of measured) {
        if (cursorX + item.totalW >= clipX - 20 && cursorX <= clipX + clipW + 20) {
          ctx.fillStyle = '#F7FBFF';
          ctx.fillText(item.entry.symbol, cursorX, midY);

          ctx.fillStyle = item.entry.isUp ? '#6DE2B6' : '#FF969F';
          ctx.fillText(item.entry.changeText, cursorX + item.symW + 8, midY);

          ctx.fillStyle = '#9EB5DC';
          ctx.fillText(item.entry.volText, cursorX + item.symW + 8 + item.chgW + 10, midY);

          ctx.fillStyle = '#E8C567';
          ctx.fillText('◆', cursorX + item.totalW - 16, midY);
        }
        cursorX += item.totalW;
      }
    }

    ctx.restore();
  }

  private drawSkyDeckArchitecture(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    const { width, deckY, roomLeft, roomRight, isCompact } = this.geo;
    const arch = this.theme.arch;
    const farShift = this.parallaxX * -13;
    const midShift = this.parallaxX * -6;

    const skyGrad = ctx.createLinearGradient(0, 0, 0, deckY);
    skyGrad.addColorStop(0, arch.skyTop);
    skyGrad.addColorStop(0.55, '#F5B89E');
    skyGrad.addColorStop(1, arch.skyBottom);
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, width, deckY);

    const sunX = width * 0.68 + farShift;
    const sunY = deckY * 0.52;
    const sunGlow = ctx.createRadialGradient(sunX, sunY, 10, sunX, sunY, 180);
    sunGlow.addColorStop(0, hexToRgba('#FFF4C8', 0.85));
    sunGlow.addColorStop(0.38, hexToRgba(arch.glowColor, 0.42));
    sunGlow.addColorStop(1, hexToRgba(arch.skyTop, 0));
    ctx.fillStyle = sunGlow;
    ctx.beginPath();
    ctx.arc(sunX, sunY, 180, 0, Math.PI * 2);
    ctx.fill();

    this.drawExteriorClouds(ctx, 0, 0, width, deckY * 0.72, 0.92);

    for (const layer of [0, 1] as const) {
      const shift = layer === 0 ? farShift : midShift;
      const fill = layer === 0 ? hexToRgba('#A77B89', 0.45) : hexToRgba('#8A5C6C', 0.62);
      const stroke = layer === 0 ? hexToRgba('#6C4856', 0.35) : hexToRgba('#4E2F3A', 0.55);

      ctx.save();
      ctx.translate(shift, 0);
      for (const b of this.skyline) {
        if (b.layer !== layer) {
          continue;
        }
        const bw = b.widthRatio * width;
        const bh = b.heightRatio * deckY;
        const bx = b.normX * width;
        const by = deckY - bh;

        ctx.fillStyle = fill;
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.25;
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeRect(bx, by, bw, bh);

        if (b.hasSpire) {
          ctx.beginPath();
          ctx.moveTo(bx + bw * 0.5, by);
          ctx.lineTo(bx + bw * 0.5, by - 18);
          ctx.stroke();
        }

        if (layer === 1) {
          const rng = mulberry32(hashSeed(b.seed));
          ctx.fillStyle = hexToRgba('#FFE39D', 0.65);
          for (let wy = by + 10; wy < deckY - 36; wy += 12) {
            for (let wx = bx + 6; wx < bx + bw - 8; wx += 10) {
              if (rng() > 0.56) {
                ctx.fillRect(wx, wy, 4, 5);
              }
            }
          }
        }
      }
      ctx.restore();
    }

    const pergolaBeamY = Math.max(84, deckY * 0.16);
    drawInkRoundedRect(ctx, roomLeft - 8, pergolaBeamY, roomRight - roomLeft + 24, 16, 4, {
      fillStyle: arch.wood,
      strokeStyle: this.theme.ink,
      lineWidth: 2,
      washColor: arch.woodDark,
      washAlpha: 0.32,
      theme: this.theme,
      seed: 410,
      boilFrame,
    });

    const rafterCount = isCompact ? 5 : 8;
    for (let i = 0; i <= rafterCount; i += 1) {
      const rx = roomLeft + ((roomRight - roomLeft) * i) / rafterCount;
      drawInkPath(
        ctx,
        [
          { x: rx, y: 0 },
          { x: rx - 10, y: pergolaBeamY },
        ],
        {
          strokeStyle: arch.woodDark,
          lineWidth: 4.5,
          wobble: 0.45,
          doublePass: false,
          seed: 420 + i * 7,
          boilFrame,
        },
      );
    }

    const postRightX = roomRight - 10;
    drawInkRoundedRect(ctx, postRightX - 10, pergolaBeamY + 14, 14, deckY - pergolaBeamY - 12, 3, {
      fillStyle: arch.wood,
      strokeStyle: this.theme.ink,
      lineWidth: 1.8,
      seed: 432,
      boilFrame,
    });

    const swags = isCompact ? 2 : 3;
    const spanW = (roomRight - roomLeft - 24) / swags;
    for (let s = 0; s < swags; s += 1) {
      const sx0 = roomLeft + 12 + s * spanW;
      const sx1 = sx0 + spanW;
      const sagY = pergolaBeamY + 46 + (s % 2) * 10;
      const midX = (sx0 + sx1) * 0.5;

      ctx.beginPath();
      ctx.moveTo(sx0, pergolaBeamY + 15);
      ctx.quadraticCurveTo(midX, sagY, sx1, pergolaBeamY + 15);
      ctx.strokeStyle = this.theme.inkSoft;
      ctx.lineWidth = 1.35;
      ctx.stroke();

      const bulbs = isCompact ? 4 : 5;
      for (let b = 1; b <= bulbs; b += 1) {
        const u = b / (bulbs + 1);
        const inv = 1 - u;
        const lx = inv * inv * sx0 + 2 * inv * u * midX + u * u * sx1;
        const ly =
          inv * inv * (pergolaBeamY + 15) +
          2 * inv * u * sagY +
          u * u * (pergolaBeamY + 15) +
          Math.sin(this.elapsedSeconds * 1.9 + s * 2 + b) * 2.2;

        if (lx > this.geo.plaque.x - 14 && ly < this.geo.plaque.y + this.geo.plaque.h + 10) {
          continue;
        }

        const glow = ctx.createRadialGradient(lx, ly + 4, 1, lx, ly + 4, 22);
        glow.addColorStop(0, hexToRgba(arch.glowColor, 0.72));
        glow.addColorStop(1, hexToRgba(arch.glowColor, 0));
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(lx, ly + 4, 22, 0, Math.PI * 2);
        ctx.fill();

        ctx.beginPath();
        ctx.ellipse(lx, ly + 4, 4.2, 5.6, 0, 0, Math.PI * 2);
        ctx.fillStyle = b % 2 === 0 ? '#FFE28A' : '#FFB482';
        ctx.fill();
        ctx.lineWidth = 1.1;
        ctx.strokeStyle = this.theme.ink;
        ctx.stroke();
      }
    }
  }

  private drawPenthouseArchitecture(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    const { width, deckY, roomLeft, roomRight, roomWidth, isCompact } = this.geo;
    const arch = this.theme.arch;
    const farShift = this.parallaxX * -12;

    const skyGrad = ctx.createLinearGradient(0, 0, 0, deckY);
    skyGrad.addColorStop(0, arch.skyTop);
    skyGrad.addColorStop(0.55, '#F6ECD4');
    skyGrad.addColorStop(1, arch.skyBottom);
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, width, deckY);

    const sunX = roomLeft + roomWidth * 0.5 + farShift;
    const sunY = deckY * 0.42;
    const sunR = clamp(Math.min(width, this.height) * 0.21, 74, 146);
    drawStippledSunburst(ctx, sunX, sunY, sunR, this.theme, this.elapsedSeconds * 0.06);

    this.drawExteriorClouds(ctx, 0, 0, width, deckY * 0.78, 0.62);

    const domeCenterX = roomLeft + roomWidth * 0.5;
    const domeBaseY = deckY - 56;
    const domeRx = roomWidth * 0.56;
    const domeRy = Math.max(190, deckY * 0.92);

    ctx.save();
    ctx.strokeStyle = hexToRgba(arch.trim, 0.56);
    ctx.lineWidth = 2.4;
    for (const scale of [1, 0.76, 0.5]) {
      ctx.beginPath();
      ctx.ellipse(domeCenterX, domeBaseY, domeRx * scale, domeRy, 0, Math.PI, 0);
      ctx.stroke();
    }
    for (const ring of [0.28, 0.55, 0.78]) {
      const ry = domeBaseY - domeRy * ring;
      if (ry > 40) {
        ctx.beginPath();
        ctx.moveTo(roomLeft, ry);
        ctx.lineTo(roomRight + 16, ry);
        ctx.strokeStyle = hexToRgba(arch.trim, 0.32);
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
    ctx.restore();

    const columnPositions = isCompact
      ? [roomLeft + 14, roomRight - 14]
      : [roomLeft + 18, roomLeft + roomWidth * 0.33, roomLeft + roomWidth * 0.67, roomRight - 18];

    for (let i = 0; i < columnPositions.length; i += 1) {
      const cx = columnPositions[i]!;
      if (cx > this.geo.plaque.x - 16 && i > 0 && i < columnPositions.length - 1) {
        continue;
      }
      const colW = isCompact ? 14 : 18;
      drawInkRoundedRect(ctx, cx - colW * 0.5, 42, colW, deckY - 40, 3, {
        fillStyle: arch.wallTop,
        strokeStyle: this.theme.inkSoft,
        lineWidth: 1.5,
        washColor: arch.wainscot,
        washAlpha: 0.35,
        theme: this.theme,
        seed: 510 + i * 13,
        boilFrame,
      });
      ctx.fillStyle = arch.brass;
      ctx.fillRect(cx - colW * 0.65, deckY - 56, colW * 1.3, 6);
      ctx.strokeStyle = this.theme.ink;
      ctx.lineWidth = 1.1;
      ctx.strokeRect(cx - colW * 0.65, deckY - 56, colW * 1.3, 6);
    }

    const railY = deckY - 38;
    ctx.fillStyle = hexToRgba(arch.wallBottom, 0.92);
    ctx.fillRect(roomLeft, railY, roomWidth + 24, 38);
    drawInkPath(
      ctx,
      [
        { x: roomLeft, y: railY },
        { x: roomRight + 16, y: railY },
      ],
      {
        strokeStyle: arch.trim,
        lineWidth: 2.6,
        wobble: 0.55,
        seed: 525,
        boilFrame,
      },
    );

    const balusterStep = isCompact ? 26 : 32;
    ctx.strokeStyle = hexToRgba(arch.trim, 0.58);
    ctx.lineWidth = 1.8;
    for (let x = roomLeft + 18; x < roomRight; x += balusterStep) {
      ctx.beginPath();
      ctx.moveTo(x, railY + 4);
      ctx.quadraticCurveTo(x - 4, railY + 19, x, deckY - 2);
      ctx.moveTo(x, railY + 4);
      ctx.quadraticCurveTo(x + 4, railY + 19, x, deckY - 2);
      ctx.stroke();
    }

    const chandX = domeCenterX;
    const chandY = Math.max(96, deckY * 0.24);
    if (chandX + 46 < this.geo.plaque.x || chandY > this.geo.plaque.y + this.geo.plaque.h) {
      ctx.strokeStyle = arch.brass;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(chandX, 0);
      ctx.lineTo(chandX, chandY);
      ctx.stroke();

      const glow = ctx.createRadialGradient(chandX, chandY + 8, 6, chandX, chandY + 8, 86);
      glow.addColorStop(0, hexToRgba(arch.glowColor, 0.55));
      glow.addColorStop(0.55, hexToRgba(arch.glowColor, 0.16));
      glow.addColorStop(1, hexToRgba(arch.glowColor, 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(chandX, chandY + 8, 86, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = this.theme.inkSoft;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(chandX, chandY + 6, 44, 10, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = arch.brass;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.ellipse(chandX, chandY + 6, 44, 10, 0, 0, Math.PI * 2);
      ctx.stroke();

      for (const ox of [-38, -18, 0, 18, 38]) {
        const cy = chandY + 3 + (Math.abs(ox) === 0 ? 4 : Math.abs(ox) < 25 ? 2 : 0);
        ctx.fillStyle = '#FFFDF5';
        ctx.fillRect(chandX + ox - 2, cy - 9, 4, 9);
        const flick = 0.8 + Math.sin(this.elapsedSeconds * 5 + ox) * 0.2;
        ctx.fillStyle = hexToRgba('#FFD466', flick);
        ctx.beginPath();
        ctx.ellipse(chandX + ox, cy - 12, 2.4, 4.2, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private drawPerspectiveFloor(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    const { width, deckY, deckHeight, roomLeft, roomRight, roomWidth } = this.geo;
    const arch = this.theme.arch;

    const floorGrad = ctx.createLinearGradient(0, deckY, 0, deckY + deckHeight);
    floorGrad.addColorStop(0, arch.floorLight);
    floorGrad.addColorStop(1, arch.floorDark);
    ctx.fillStyle = floorGrad;
    ctx.fillRect(0, deckY, width, deckHeight);

    const vanishX = roomLeft + roomWidth * 0.5;
    const vanishY = deckY - deckHeight * 1.15;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, deckY, width, deckHeight);
    ctx.clip();

    if (this.floorId === 2) {
      const cols = 12;
      const rows = 5;
      const rowT = [0, 0.16, 0.34, 0.56, 0.8, 1];
      for (let r = 0; r < rows; r += 1) {
        const y0 = deckY + deckHeight * rowT[r]!;
        const y1 = deckY + deckHeight * rowT[r + 1]!;
        const s0 = (y0 - vanishY) / (deckY - vanishY);
        const s1 = (y1 - vanishY) / (deckY - vanishY);
        for (let c = -2; c < cols + 2; c += 1) {
          if ((r + c) % 2 !== 0) {
            continue;
          }
          const bx0 = (c / cols) * width;
          const bx1 = ((c + 1) / cols) * width;
          const x00 = vanishX + (bx0 - vanishX) * s0;
          const x10 = vanishX + (bx1 - vanishX) * s0;
          const x11 = vanishX + (bx1 - vanishX) * s1;
          const x01 = vanishX + (bx0 - vanishX) * s1;
          ctx.beginPath();
          ctx.moveTo(x00, y0);
          ctx.lineTo(x10, y0);
          ctx.lineTo(x11, y1);
          ctx.lineTo(x01, y1);
          ctx.closePath();
          ctx.fillStyle = hexToRgba(arch.floorDark, 0.58);
          ctx.fill();
        }
      }
    }

    const rowSplits = [0.18, 0.39, 0.64, 0.9];
    ctx.strokeStyle = hexToRgba(this.theme.inkSoft, this.floorId === 4 ? 0.28 : 0.17);
    ctx.lineWidth = 1.1;
    for (const frac of rowSplits) {
      const y = deckY + deckHeight * frac;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    const colCount = this.floorId === 4 ? 14 : 10;
    for (let i = -2; i <= colCount + 2; i += 1) {
      const topX = (i / colCount) * width;
      const botScale = (deckY + deckHeight - vanishY) / (deckY - vanishY);
      const botX = vanishX + (topX - vanishX) * botScale;
      ctx.beginPath();
      ctx.moveTo(topX, deckY);
      ctx.lineTo(botX, deckY + deckHeight);
      ctx.stroke();

      if (this.floorId === 4) {
        ctx.fillStyle = hexToRgba(arch.woodDark, 0.45);
        for (const frac of rowSplits) {
          const y = deckY + deckHeight * frac;
          const s = (y - vanishY) / (deckY - vanishY);
          const nx = vanishX + (topX - vanishX) * s;
          ctx.beginPath();
          ctx.arc(nx + 4, y - 3, 1.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    if (this.floorId === 1) {
      const rugW = Math.min(roomWidth * 0.62, 460);
      const rugH = deckHeight * 0.44;
      const rugX = roomLeft + (roomWidth - rugW) * 0.5;
      const rugY = deckY + deckHeight * 0.28;
      this.drawWovenRug(ctx, rugX, rugY, rugW, rugH, arch.rugPrimary, arch.rugAccent, 181, boilFrame);
    } else if (this.floorId === 2) {
      const rugX = roomLeft + 18;
      const rugW = Math.min(roomWidth * 0.46, 360);
      const rugH = deckHeight * 0.38;
      const rugY = deckY + deckHeight * 0.32;
      this.drawWovenRug(ctx, rugX, rugY, rugW, rugH, arch.rugPrimary, arch.rugAccent, 282, boilFrame);
    } else if (this.floorId === 3) {
      drawCircuitRail(
        ctx,
        [
          { x: roomLeft + 14, y: deckY + deckHeight - 20 },
          { x: roomRight - 14, y: deckY + deckHeight - 20 },
        ],
        this.theme,
        {
          color: this.theme.cobalt,
          pulseColor: this.theme.verdigris,
          lineWidth: 2,
          pulseProgress: 1 - ((this.elapsedSeconds * 0.22) % 1),
          beadCount: 6,
        },
      );
    } else if (this.floorId === 4) {
      const rugW = Math.min(roomWidth * 0.5, 340);
      const rugH = deckHeight * 0.36;
      const rugX = roomLeft + roomWidth * 0.44;
      const rugY = deckY + deckHeight * 0.32;
      this.drawWovenRug(ctx, rugX, rugY, rugW, rugH, arch.rugPrimary, arch.rugAccent, 484, boilFrame);
    } else if (this.floorId === 5) {
      const rugX = roomLeft + 12;
      const rugW = roomWidth - 28;
      const rugH = deckHeight * 0.42;
      const rugY = deckY + deckHeight * 0.3;
      this.drawWovenRug(ctx, rugX, rugY, rugW, rugH, arch.rugPrimary, arch.rugAccent, 585, boilFrame);
    }

    drawDitherRect(
      ctx,
      0,
      deckY + deckHeight - 26,
      width,
      26,
      hexToRgba(arch.vignette, 0.14),
      0.24,
    );
    ctx.restore();

    drawInkPath(
      ctx,
      [
        { x: 0, y: deckY },
        { x: width, y: deckY },
      ],
      {
        strokeStyle: this.theme.ink,
        lineWidth: 2.3,
        wobble: 0.7,
        stepLength: 24,
        doublePass: true,
        seed: 700 + this.floorId * 13,
        boilFrame,
      },
    );
  }

  private drawWovenRug(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    primary: string,
    accent: string,
    seed: number,
    boilFrame: BoilFrame,
  ): void {
    const skew = 18;
    const pts: readonly Point[] = [
      { x: x + skew, y },
      { x: x + w - skew, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ];
    drawWashShape(ctx, pts, primary, this.theme, 2, 3, 0.28);
    drawInkPath(ctx, pts, {
      closed: true,
      fillStyle: hexToRgba(primary, 0.72),
      strokeStyle: this.theme.inkSoft,
      lineWidth: 1.6,
      wobble: 0.55,
      seed,
      boilFrame,
    });

    const inset = 9;
    const innerPts: readonly Point[] = [
      { x: x + skew + inset, y: y + inset * 0.65 },
      { x: x + w - skew - inset, y: y + inset * 0.65 },
      { x: x + w - inset, y: y + h - inset * 0.65 },
      { x: x + inset, y: y + h - inset * 0.65 },
    ];
    drawInkPath(ctx, innerPts, {
      closed: true,
      strokeStyle: accent,
      lineWidth: 2.2,
      wobble: 0.4,
      doublePass: false,
      seed: seed + 1,
      boilFrame,
    });

    ctx.strokeStyle = hexToRgba(accent, 0.85);
    ctx.lineWidth = 1.3;
    const tasselCount = 6;
    for (let i = 0; i < tasselCount; i += 1) {
      const t = (i + 0.5) / tasselCount;
      const ly = y + h * t;
      const lx = x + skew * (1 - t);
      const rx = x + w - skew * (1 - t);
      ctx.beginPath();
      ctx.moveTo(lx - 7, ly);
      ctx.lineTo(lx, ly);
      ctx.moveTo(rx, ly);
      ctx.lineTo(rx + 7, ly);
      ctx.stroke();
    }
  }

  private drawMidgroundProps(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    if (this.floorId === 1) {
      this.drawBasementProps(ctx, boilFrame);
    } else if (this.floorId === 2) {
      this.drawLobbyProps(ctx, boilFrame);
    } else if (this.floorId === 3) {
      this.drawTradingProps(ctx, boilFrame);
    } else if (this.floorId === 4) {
      this.drawSkyDeckProps(ctx, boilFrame);
    } else {
      this.drawPenthouseProps(ctx, boilFrame);
    }
  }

  private drawBasementProps(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    const { deckY, roomLeft, roomWidth, isCompact } = this.geo;
    const arch = this.theme.arch;

    const boilerX = roomLeft + (isCompact ? 26 : 52);
    const boilerY = deckY - 82;
    const boilerW = isCompact ? 54 : 68;
    const boilerH = 84;

    drawInkPath(
      ctx,
      [
        { x: boilerX + boilerW * 0.35, y: boilerY },
        { x: boilerX + boilerW * 0.35, y: 0 },
      ],
      {
        strokeStyle: arch.woodDark,
        lineWidth: 7,
        wobble: 0.4,
        doublePass: false,
        seed: 171,
        boilFrame,
      },
    );
    drawInkPath(
      ctx,
      [
        { x: boilerX + boilerW * 0.65, y: boilerY + 12 },
        { x: boilerX + boilerW * 0.65, y: boilerY - 26 },
        { x: roomLeft - 4, y: boilerY - 26 },
      ],
      {
        strokeStyle: arch.wood,
        lineWidth: 5,
        wobble: 0.35,
        doublePass: false,
        seed: 172,
        boilFrame,
      },
    );

    drawInkRoundedRect(ctx, boilerX, boilerY, boilerW, boilerH, 14, {
      fillStyle: arch.wood,
      strokeStyle: this.theme.ink,
      lineWidth: 1.9,
      washColor: arch.woodDark,
      washAlpha: 0.34,
      theme: this.theme,
      seed: 173,
      boilFrame,
    });

    const gaugeX = boilerX + boilerW * 0.5;
    const gaugeY = boilerY + 28;
    ctx.beginPath();
    ctx.arc(gaugeX, gaugeY, 12, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFDF4';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = arch.brass;
    ctx.stroke();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = this.theme.ink;
    ctx.stroke();

    const needleAngle =
      -Math.PI * 0.65 +
      Math.sin(this.elapsedSeconds * 2.8) * 0.16 +
      this.boilerPulseTimer * 1.1;
    ctx.beginPath();
    ctx.moveTo(gaugeX, gaugeY);
    ctx.lineTo(gaugeX + Math.cos(needleAngle) * 8.5, gaugeY + Math.sin(needleAngle) * 8.5);
    ctx.strokeStyle = this.theme.vermilion;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    this.ambientHitRegions.push({
      kind: 'boiler',
      index: 1,
      rect: { x: boilerX - 6, y: boilerY - 6, w: boilerW + 12, h: boilerH + 12 },
    });

    const tableW = isCompact ? 96 : 124;
    const tableH = 38;
    const tableX = roomLeft + roomWidth * 0.5 - tableW * 0.5;
    const tableY = deckY - tableH + 6;

    drawInkRoundedRect(ctx, tableX + 8, tableY + 10, 8, tableH - 8, 2, {
      fillStyle: arch.woodDark,
      strokeStyle: this.theme.ink,
      lineWidth: 1.5,
      seed: 176,
      boilFrame,
    });
    drawInkRoundedRect(ctx, tableX + tableW - 16, tableY + 10, 8, tableH - 8, 2, {
      fillStyle: arch.woodDark,
      strokeStyle: this.theme.ink,
      lineWidth: 1.5,
      seed: 177,
      boilFrame,
    });
    drawInkRoundedRect(ctx, tableX, tableY, tableW, 12, 4, {
      fillStyle: arch.wood,
      strokeStyle: this.theme.ink,
      lineWidth: 1.8,
      washColor: arch.woodDark,
      washAlpha: 0.3,
      theme: this.theme,
      seed: 178,
      boilFrame,
    });

    const kettleX = tableX + tableW * 0.45;
    const kettleY = tableY - 2;
    const kettleHop = Math.sin(this.kettlePulseTimer * Math.PI * 3) * this.kettlePulseTimer * 3;
    ctx.save();
    ctx.translate(kettleX, kettleY - Math.abs(kettleHop));
    ctx.beginPath();
    ctx.ellipse(0, -9, 13, 10, 0, 0, Math.PI * 2);
    ctx.fillStyle = arch.brass;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = this.theme.ink;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -18, 8, Math.PI, 0);
    ctx.strokeStyle = this.theme.inkSoft;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(11, -10);
    ctx.lineTo(19, -17);
    ctx.strokeStyle = this.theme.ink;
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.restore();

    for (const wisp of this.steamWisps) {
      const cycle = (this.elapsedSeconds * wisp.speed + wisp.phase) % 1;
      const boost = 1 + this.kettlePulseTimer * 0.9;
      const sx = kettleX + 18 + Math.sin(cycle * Math.PI * 2 + wisp.phase) * 5 + wisp.drift * cycle;
      const sy = kettleY - 20 - cycle * 38 * boost;
      const alpha = Math.sin(cycle * Math.PI) * (0.48 + this.kettlePulseTimer * 0.25);
      ctx.beginPath();
      ctx.arc(sx, sy, wisp.size * (0.65 + cycle * 0.7), 0, Math.PI * 2);
      ctx.fillStyle = hexToRgba('#FFFFFF', alpha);
      ctx.fill();
    }

    for (const cx of [tableX + 22, tableX + tableW - 24]) {
      ctx.fillStyle = this.theme.surface;
      ctx.strokeStyle = this.theme.ink;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.roundRect(cx - 5, tableY - 9, 10, 9, 2);
      ctx.fill();
      ctx.stroke();
    }

    this.ambientHitRegions.push({
      kind: 'kettle',
      index: 2,
      rect: { x: tableX, y: tableY - 28, w: tableW, h: tableH + 28 },
    });

    const crateX = roomLeft + roomWidth - (isCompact ? 76 : 114);
    const crateY = deckY - 36;
    drawInkRoundedRect(ctx, crateX, crateY, 44, 38, 3, {
      fillStyle: arch.wood,
      strokeStyle: this.theme.ink,
      lineWidth: 1.6,
      seed: 184,
      boilFrame,
    });
    drawInkRoundedRect(ctx, crateX + 34, crateY + 12, 32, 26, 3, {
      fillStyle: arch.woodDark,
      strokeStyle: this.theme.ink,
      lineWidth: 1.5,
      seed: 185,
      boilFrame,
    });

    const candles = [
      { x: crateX + 14, y: crateY, h: 16 },
      { x: crateX + 28, y: crateY, h: 11 },
      { x: crateX + 48, y: crateY + 12, h: 13 },
    ];
    for (let i = 0; i < candles.length; i += 1) {
      const c = candles[i]!;
      ctx.fillStyle = '#FFF7DE';
      ctx.strokeStyle = this.theme.ink;
      ctx.lineWidth = 1.1;
      ctx.fillRect(c.x - 3.5, c.y - c.h, 7, c.h);
      ctx.strokeRect(c.x - 3.5, c.y - c.h, 7, c.h);
      const flick = 0.85 + Math.sin(this.elapsedSeconds * 6 + i * 2) * 0.15;
      const g = ctx.createRadialGradient(c.x, c.y - c.h - 4, 1, c.x, c.y - c.h - 4, 18 * flick);
      g.addColorStop(0, hexToRgba(arch.glowColor, 0.72));
      g.addColorStop(1, hexToRgba(arch.glowColor, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(c.x, c.y - c.h - 4, 18 * flick, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFE066';
      ctx.beginPath();
      ctx.ellipse(c.x, c.y - c.h - 4, 2.3, 4, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawLobbyProps(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    const { deckY, roomLeft, roomRight, roomWidth, isCompact } = this.geo;
    const arch = this.theme.arch;

    const dirX = roomLeft + roomWidth * 0.68;
    const dirY = deckY - 126;
    if (!isCompact && dirX + 86 < this.geo.plaque.x + this.geo.plaque.w) {
      drawInkRoundedRect(ctx, dirX, dirY, 84, 58, 5, {
        fillStyle: '#233A33',
        strokeStyle: arch.woodDark,
        lineWidth: 3.2,
        seed: 240,
        boilFrame,
      });
      ctx.font = `700 7.5px ${MONO_FONT}`;
      ctx.fillStyle = arch.brassHighlight;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const labels = ['F5 PENTHOUSE', 'F4 SKY DECK', 'F3 TRADING', 'F2 LOBBY', 'F1 CELLAR'];
      for (let i = 0; i < labels.length; i += 1) {
        ctx.fillText(labels[i]!, dirX + 9, dirY + 12 + i * 9);
      }
    }

    const deskW = isCompact ? 116 : 156;
    const deskH = 48;
    const deskX = roomLeft + roomWidth * 0.34 - deskW * 0.5;
    const deskY = deckY - deskH + 8;

    drawInkRoundedRect(ctx, deskX, deskY, deskW, deskH, 10, {
      fillStyle: arch.wood,
      strokeStyle: this.theme.ink,
      lineWidth: 1.9,
      washColor: arch.woodDark,
      washAlpha: 0.3,
      theme: this.theme,
      seed: 250,
      boilFrame,
    });
    drawInkRoundedRect(ctx, deskX - 6, deskY - 6, deskW + 12, 11, 5, {
      fillStyle: '#E4B788',
      strokeStyle: this.theme.ink,
      lineWidth: 1.7,
      seed: 251,
      boilFrame,
    });

    ctx.strokeStyle = hexToRgba(arch.woodDark, 0.55);
    ctx.lineWidth = 1.4;
    ctx.strokeRect(deskX + 12, deskY + 13, deskW - 24, deskH - 22);

    drawStenciledTag(ctx, deskX + deskW * 0.5, deskY + deskH * 0.54, 'CONCIERGE', this.theme, {
      align: 'center',
      fontSize: 8,
      paddingX: 6,
      paddingY: 2,
      bgColor: arch.brassHighlight,
      textColor: this.theme.ink,
      borderColor: arch.woodDark,
    });

    const bellX = deskX + deskW * 0.72;
    const bellY = deskY - 6;
    const bounce =
      this.bellBounceTimer > 0
        ? Math.abs(Math.sin(this.bellBounceTimer * Math.PI * 4)) * 7 * this.bellBounceTimer
        : 0;

    if (this.bellBounceTimer > 0) {
      const p = 1 - this.bellBounceTimer / 0.85;
      ctx.save();
      ctx.beginPath();
      ctx.arc(bellX, bellY - 8, 12 + p * 28, Math.PI * 1.1, Math.PI * 1.9);
      ctx.strokeStyle = hexToRgba(arch.brass, (1 - p) * 0.9);
      ctx.lineWidth = 2.2 * (1 - p * 0.5);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(bellX, bellY - 8, 18 + p * 38, Math.PI * 1.15, Math.PI * 1.85);
      ctx.strokeStyle = hexToRgba(this.theme.gold, (1 - p) * 0.65);
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(bellX, bellY - bounce);
    ctx.fillStyle = arch.woodDark;
    ctx.fillRect(-10, -2, 20, 3);
    ctx.beginPath();
    ctx.arc(0, -2, 9.5, Math.PI, 0);
    ctx.closePath();
    ctx.fillStyle = arch.brass;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = this.theme.ink;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-3, -6, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = arch.brassHighlight;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, -13, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = arch.brassHighlight;
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    this.ambientHitRegions.push({
      kind: 'bell',
      index: 100,
      rect: { x: bellX - 20, y: bellY - 28, w: 40, h: 32 },
    });

    const planters = [roomLeft + 34, roomRight - 38];
    for (let i = 0; i < planters.length; i += 1) {
      const px = planters[i]!;
      const py = deckY + 6;
      const fernAngles = [-1.15, -0.78, -0.4, 0.35, 0.76, 1.12];
      ctx.save();
      ctx.lineCap = 'round';
      for (let f = 0; f < fernAngles.length; f += 1) {
        const ang = fernAngles[f]!;
        const sway = Math.sin(this.elapsedSeconds * 1.4 + i * 2 + f) * 0.06;
        const len = 26 + (f % 2) * 10;
        const ex = px + Math.sin(ang + sway) * len;
        const ey = py - 24 - Math.cos(ang + sway) * len;
        const cx = px + Math.sin(ang + sway) * len * 0.52;
        const cy = py - 24 - Math.cos(ang + sway) * len * 0.72;
        ctx.strokeStyle = f % 2 === 0 ? '#3E9A7A' : '#58B692';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(px, py - 24);
        ctx.quadraticCurveTo(cx, cy, ex, ey);
        ctx.stroke();
      }
      ctx.restore();

      const potPts: readonly Point[] = [
        { x: px - 22, y: py - 24 },
        { x: px + 22, y: py - 24 },
        { x: px + 16, y: py + 4 },
        { x: px - 16, y: py + 4 },
      ];
      drawInkPath(ctx, potPts, {
        closed: true,
        fillStyle: '#D58468',
        strokeStyle: this.theme.ink,
        lineWidth: 1.6,
        seed: 260 + i * 7,
        boilFrame,
      });
      drawInkRoundedRect(ctx, px - 25, py - 28, 50, 7, 3, {
        fillStyle: '#E49B7E',
        strokeStyle: this.theme.ink,
        lineWidth: 1.5,
        seed: 265 + i * 7,
        boilFrame,
      });
    }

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

  private drawTradingProps(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    const { deckY, roomLeft, roomRight, roomWidth, isCompact } = this.geo;
    const arch = this.theme.arch;

    const railY = deckY - 14;
    drawCircuitRail(
      ctx,
      [
        { x: roomLeft + 8, y: railY },
        { x: roomLeft + 74, y: railY },
        { x: roomLeft + 92, y: railY + 10 },
        { x: roomRight - 8, y: railY + 10 },
      ],
      this.theme,
      {
        color: this.theme.cobalt,
        pulseColor: this.theme.gold,
        lineWidth: 1.8,
        pulseProgress: (this.elapsedSeconds * 0.19) % 1,
        beadCount: 5,
      },
    );

    const deskCount = isCompact ? 2 : 3;
    const deskW = isCompact ? 112 : 138;
    const deskH = 38;
    for (let i = 0; i < deskCount; i += 1) {
      const t = (i + 0.5) / (deskCount + 0.55);
      const dx = roomLeft + roomWidth * t - deskW * 0.4;
      const dy = deckY - deskH + 4;

      drawInkRoundedRect(ctx, dx, dy, deskW, deskH, 6, {
        fillStyle: arch.wood,
        strokeStyle: this.theme.ink,
        lineWidth: 1.75,
        washColor: arch.woodDark,
        washAlpha: 0.28,
        theme: this.theme,
        seed: 340 + i * 11,
        boilFrame,
      });

      const monW = 46;
      const monH = 32;
      const monX = dx + deskW * 0.5 - monW * 0.5;
      const monY = dy - monH - 2;

      drawInkRoundedRect(ctx, dx + 10, dy - 7, deskW - 20, 9, 3, {
        fillStyle: arch.woodDark,
        strokeStyle: this.theme.ink,
        lineWidth: 1.4,
        seed: 345 + i * 11,
        boilFrame,
      });

      const scrGlow = ctx.createRadialGradient(
        monX + monW * 0.5,
        monY + monH * 0.5,
        4,
        monX + monW * 0.5,
        monY + monH * 0.5,
        44,
      );
      scrGlow.addColorStop(0, hexToRgba(arch.glowColor, 0.25));
      scrGlow.addColorStop(1, hexToRgba(arch.glowColor, 0));
      ctx.fillStyle = scrGlow;
      ctx.beginPath();
      ctx.arc(monX + monW * 0.5, monY + monH * 0.5, 44, 0, Math.PI * 2);
      ctx.fill();

      drawInkRoundedRect(ctx, monX, monY, monW, monH, 5, {
        fillStyle: '#19243B',
        strokeStyle: this.theme.ink,
        lineWidth: 1.7,
        seed: 350 + i * 11,
        boilFrame,
      });

      const surge = this.deskPulseTimer > 0 ? 1 + this.deskPulseTimer * 0.45 : 1;
      for (let c = 0; c < 6; c += 1) {
        const wave = Math.sin(this.elapsedSeconds * 1.9 + i * 1.7 + c * 0.9);
        const h = (5 + Math.abs(wave) * 11) * surge;
        const up = wave >= -0.1;
        const cx = monX + 6 + c * 6;
        const baseY = monY + monH - 6;
        ctx.fillStyle = up ? '#68DFB5' : '#F28590';
        ctx.fillRect(cx, baseY - Math.min(20, h), 4, Math.min(20, h));
      }

      this.ambientHitRegions.push({
        kind: 'desk',
        index: 3,
        rect: { x: monX - 6, y: monY - 6, w: monW + 12, h: monH + deskH },
      });
    }

    if (!isCompact) {
      const boardW = 118;
      const boardH = 66;
      const boardX = roomRight - boardW - 14;
      const boardY = deckY - boardH - 22;

      drawInkRoundedRect(ctx, boardX, boardY, boardW, boardH, 6, {
        fillStyle: '#23324D',
        strokeStyle: arch.brass,
        lineWidth: 2.2,
        seed: 377,
        boilFrame,
      });

      const totalVol = this.trendingPools.reduce((sum, p) => sum + (p.volume24hUsd || 0), 0);
      const volText = totalVol > 0 ? formatUsd(totalVol) : '$84.6M';
      ctx.font = `700 8.5px ${MONO_FONT}`;
      ctx.fillStyle = '#9FB7E0';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('24H PIT VOL', boardX + 10, boardY + 16);
      ctx.font = `700 13px ${MONO_FONT}`;
      ctx.fillStyle = '#6DE2B6';
      ctx.fillText(volText, boardX + 10, boardY + 35);
      ctx.font = `600 8px ${MONO_FONT}`;
      ctx.fillStyle = '#F5D87F';
      ctx.fillText(`${Math.max(5, this.trendingPools.length)} HOT POOLS`, boardX + 10, boardY + 52);
    }
  }

  private drawSkyDeckProps(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    const { deckY, roomLeft, roomRight, roomWidth, isCompact } = this.geo;
    const arch = this.theme.arch;

    const railTopY = deckY - 38;
    drawInkPath(
      ctx,
      [
        { x: roomLeft, y: railTopY },
        { x: roomRight + 10, y: railTopY },
      ],
      {
        strokeStyle: arch.woodDark,
        lineWidth: 3.4,
        wobble: 0.55,
        seed: 440,
        boilFrame,
      },
    );
    drawInkPath(
      ctx,
      [
        { x: roomLeft, y: railTopY + 16 },
        { x: roomRight + 10, y: railTopY + 16 },
      ],
      {
        strokeStyle: hexToRgba(arch.woodDark, 0.72),
        lineWidth: 1.5,
        wobble: 0.4,
        doublePass: false,
        seed: 441,
        boilFrame,
      },
    );
    const step = isCompact ? 28 : 36;
    ctx.strokeStyle = hexToRgba(arch.woodDark, 0.72);
    ctx.lineWidth = 1.8;
    for (let x = roomLeft + 14; x < roomRight; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, railTopY);
      ctx.lineTo(x, deckY);
      ctx.stroke();
    }

    const scopeX = roomLeft + (isCompact ? 54 : 96);
    const scopeY = deckY + 4;
    const tilt = -0.34 - Math.sin(this.telescopePulseTimer * Math.PI) * 0.22;

    ctx.save();
    ctx.strokeStyle = arch.woodDark;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(scopeX, scopeY - 36);
    ctx.lineTo(scopeX - 18, scopeY);
    ctx.moveTo(scopeX, scopeY - 36);
    ctx.lineTo(scopeX + 16, scopeY);
    ctx.moveTo(scopeX, scopeY - 36);
    ctx.lineTo(scopeX - 2, scopeY - 2);
    ctx.stroke();

    ctx.translate(scopeX, scopeY - 38);
    ctx.rotate(tilt);
    drawInkRoundedRect(ctx, -20, -6, 48, 12, 5, {
      fillStyle: arch.brass,
      strokeStyle: this.theme.ink,
      lineWidth: 1.7,
      seed: 452,
      boilFrame,
    });
    ctx.fillStyle = arch.brassHighlight;
    ctx.fillRect(-14, -3, 34, 2.5);
    ctx.beginPath();
    ctx.ellipse(28, 0, 3.5, 7, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#E8F6FF';
    ctx.fill();
    ctx.strokeStyle = this.theme.ink;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();

    if (this.telescopePulseTimer > 0) {
      const p = 1 - this.telescopePulseTimer / 0.95;
      ctx.beginPath();
      ctx.arc(scopeX + 26, scopeY - 50, 4 + p * 18, 0, Math.PI * 2);
      ctx.strokeStyle = hexToRgba(arch.brassHighlight, (1 - p) * 0.85);
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }

    this.ambientHitRegions.push({
      kind: 'telescope',
      index: 4,
      rect: { x: scopeX - 28, y: scopeY - 62, w: 66, h: 66 },
    });

    const loungeX = roomLeft + roomWidth * 0.7;
    const loungeY = deckY + 4;
    if (!isCompact) {
      drawInkRoundedRect(ctx, loungeX - 38, loungeY - 24, 54, 14, 5, {
        fillStyle: '#F8B9A6',
        strokeStyle: this.theme.ink,
        lineWidth: 1.5,
        seed: 460,
        boilFrame,
      });
      drawInkRoundedRect(ctx, loungeX - 42, loungeY - 12, 62, 10, 3, {
        fillStyle: arch.wood,
        strokeStyle: this.theme.ink,
        lineWidth: 1.5,
        seed: 461,
        boilFrame,
      });

      const tableX = loungeX + 34;
      drawInkRoundedRect(ctx, tableX, loungeY - 18, 28, 18, 4, {
        fillStyle: arch.wood,
        strokeStyle: this.theme.ink,
        lineWidth: 1.5,
        seed: 462,
        boilFrame,
      });

      const lx = tableX + 14;
      const ly = loungeY - 26;
      const lglow = ctx.createRadialGradient(lx, ly, 2, lx, ly, 26);
      lglow.addColorStop(0, hexToRgba(arch.glowColor, 0.72));
      lglow.addColorStop(1, hexToRgba(arch.glowColor, 0));
      ctx.fillStyle = lglow;
      ctx.beginPath();
      ctx.arc(lx, ly, 26, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFE38A';
      ctx.strokeStyle = this.theme.ink;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.roundRect(lx - 5, ly - 7, 10, 13, 2);
      ctx.fill();
      ctx.stroke();

      drawInkRoundedRect(ctx, tableX + 38, loungeY - 24, 54, 14, 5, {
        fillStyle: '#F8B9A6',
        strokeStyle: this.theme.ink,
        lineWidth: 1.5,
        seed: 465,
        boilFrame,
      });
      drawInkRoundedRect(ctx, tableX + 34, loungeY - 12, 62, 10, 3, {
        fillStyle: arch.wood,
        strokeStyle: this.theme.ink,
        lineWidth: 1.5,
        seed: 466,
        boilFrame,
      });
    }
  }

  private drawPenthouseProps(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    const { deckY, roomLeft, roomWidth, isCompact } = this.geo;
    const arch = this.theme.arch;

    const topPools: { readonly symbol: string; readonly changeLabel: string }[] = [];
    for (const pool of this.trendingPools.slice(0, 3)) {
      const sym = pool.symbol.replace(/^\$/, '').toUpperCase().slice(0, 6);
      const pct = Number.isFinite(pool.priceChange24hPct) ? pool.priceChange24hPct : 0;
      const sign = pct >= 0 ? '+' : '';
      topPools.push({ symbol: sym || 'SOL', changeLabel: `${sign}${pct.toFixed(0)}%` });
    }
    if (topPools.length < 3) {
      const npcs = this.npcsByFloor.get(5) ?? [];
      for (const npc of npcs) {
        if (topPools.length >= 3) {
          break;
        }
        const sym = npc.tokenSymbol.replace(/^\$/, '').toUpperCase().slice(0, 6);
        if (sym.length > 0 && !topPools.some((t) => t.symbol === sym)) {
          topPools.push({ symbol: sym, changeLabel: formatSignedUsd(npc.realizedPnlUsd) });
        }
      }
    }
    const fallbackSyms = ['SOL', 'JUP', 'BONK'];
    while (topPools.length < 3) {
      topPools.push({ symbol: fallbackSyms[topPools.length] ?? 'SOL', changeLabel: 'LIVE' });
    }

    const centerX = roomLeft + roomWidth * 0.5;
    const spread = isCompact ? 76 : 124;
    const layouts: readonly {
      readonly rank: 1 | 2 | 3;
      readonly poolIdx: 0 | 1 | 2;
      readonly x: number;
      readonly h: number;
      readonly sealColor: string;
    }[] = [
      { rank: 2, poolIdx: 1, x: centerX - spread, h: 48, sealColor: '#98A8C4' },
      { rank: 1, poolIdx: 0, x: centerX, h: 64, sealColor: arch.brass },
      { rank: 3, poolIdx: 2, x: centerX + spread, h: 42, sealColor: '#CE8560' },
    ];

    for (const ped of layouts) {
      const token = topPools[ped.poolIdx]!;
      const pedW = isCompact ? 54 : 68;
      const pedX = ped.x - pedW * 0.5;
      const pedY = deckY - ped.h + 8;
      const pulse = this.pedestalPulseTimers[ped.poolIdx] ?? 0;

      drawInkRoundedRect(ctx, pedX, pedY, pedW, ped.h, 5, {
        fillStyle: arch.wallTop,
        strokeStyle: this.theme.ink,
        lineWidth: 1.75,
        washColor: arch.wainscot,
        washAlpha: 0.45,
        theme: this.theme,
        seed: 560 + ped.rank * 11,
        boilFrame,
      });

      drawInkRoundedRect(ctx, pedX - 5, pedY - 5, pedW + 10, 8, 3, {
        fillStyle: arch.brass,
        strokeStyle: this.theme.ink,
        lineWidth: 1.5,
        seed: 570 + ped.rank * 11,
        boilFrame,
      });

      const sealY = pedY - 26 - Math.sin(this.elapsedSeconds * 2.1 + ped.rank) * 3 - pulse * 7;
      const auraR = (isCompact ? 24 : 30) + pulse * 14;
      const aura = ctx.createRadialGradient(ped.x, sealY, 4, ped.x, sealY, auraR);
      aura.addColorStop(0, hexToRgba(arch.glowColor, 0.65));
      aura.addColorStop(1, hexToRgba(arch.glowColor, 0));
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(ped.x, sealY, auraR, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.strokeStyle = hexToRgba(arch.brass, 0.52);
      ctx.lineWidth = 1.25;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(ped.x, sealY, isCompact ? 21 : 25, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      drawWaxSeal(
        ctx,
        ped.x,
        sealY,
        isCompact ? 16 : 20,
        token.symbol,
        ped.sealColor,
        this.theme,
        pulse > 0 ? 1 - pulse : (this.elapsedSeconds * 0.35 + ped.rank * 0.3) % 1,
      );

      drawStenciledTag(
        ctx,
        ped.x,
        pedY + ped.h * 0.55,
        `#${ped.rank} ${token.changeLabel}`,
        this.theme,
        {
          align: 'center',
          fontSize: isCompact ? 7.5 : 8.5,
          paddingX: 4,
          paddingY: 2,
          bgColor: arch.brassHighlight,
          textColor: this.theme.ink,
          borderColor: arch.trim,
        },
      );

      this.ambientHitRegions.push({
        kind: 'pedestal',
        index: 5 + ped.poolIdx,
        rect: { x: pedX - 8, y: sealY - 24, w: pedW + 16, h: ped.h + 52 },
      });
    }
  }

  private drawElevatorCar(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    const { x, y, w, h } = this.geo.shaft;
    const arch = this.theme.arch;
    const isMoving = this.transitionDir !== null && this.transitionProgress < 1;

    let doorOpen = 1;
    if (isMoving) {
      if (this.transitionProgress < 0.38) {
        doorOpen = 1 - easeOutCubic(this.transitionProgress / 0.38);
      } else if (this.transitionProgress < 0.56) {
        doorOpen = 0;
      } else {
        doorOpen = easeOutCubic((this.transitionProgress - 0.56) / 0.44);
      }
    }

    drawInkRoundedRect(ctx, x, y, w, h, 10, {
      fillStyle: arch.woodDark,
      strokeStyle: this.theme.ink,
      lineWidth: 2,
      washColor: arch.brass,
      washAlpha: 0.25,
      theme: this.theme,
      seed: 601,
      boilFrame,
    });

    const dialR = Math.min(w * 0.42, 34);
    const dialCx = x + w * 0.5;
    const dialCy = y + dialR + 12;

    ctx.save();
    ctx.beginPath();
    ctx.arc(dialCx, dialCy, dialR, Math.PI, 0);
    ctx.closePath();
    ctx.fillStyle = '#FFF9E8';
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = arch.brass;
    ctx.stroke();
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = this.theme.ink;
    ctx.stroke();

    for (let i = 0; i < FLOOR_IDS.length; i += 1) {
      const fid = FLOOR_IDS[i]!;
      const angle = Math.PI + (i / (FLOOR_IDS.length - 1)) * Math.PI;
      const tx = dialCx + Math.cos(angle) * (dialR * 0.73);
      const ty = dialCy + Math.sin(angle) * (dialR * 0.73);
      ctx.font = `700 ${this.geo.isCompact ? 6.5 : 7.5}px ${MONO_FONT}`;
      ctx.fillStyle = fid === this.floorId ? this.theme.vermilion : this.theme.inkSoft;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(fid), tx, ty);
    }

    const needleNorm = clamp((this.dialFloor - 1) / 4, 0, 1);
    const needleAngle = Math.PI + needleNorm * Math.PI;
    ctx.beginPath();
    ctx.moveTo(dialCx, dialCy - 1);
    ctx.lineTo(
      dialCx + Math.cos(needleAngle) * (dialR * 0.56),
      dialCy + Math.sin(needleAngle) * (dialR * 0.56),
    );
    ctx.strokeStyle = this.theme.vermilion;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(dialCx, dialCy - 1, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = arch.brass;
    ctx.fill();
    ctx.strokeStyle = this.theme.ink;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    const shaftInnerTop = dialCy + 10;
    const shaftInnerH = Math.max(80, y + h - shaftInnerTop - 8);
    drawDitherRect(
      ctx,
      x + 8,
      shaftInnerTop,
      w - 16,
      shaftInnerH,
      'rgba(20, 24, 34, 0.28)',
      0.24,
    );

    const cableScroll = isMoving
      ? (this.transitionDir === 'up' ? -1 : 1) * this.elapsedSeconds * 58
      : 0;
    ctx.save();
    ctx.strokeStyle = hexToRgba(arch.brassHighlight, 0.65);
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.lineDashOffset = cableScroll;
    const c1 = x + w * 0.36;
    const c2 = x + w * 0.64;
    ctx.beginPath();
    ctx.moveTo(c1, shaftInnerTop);
    ctx.lineTo(c1, y + h - 8);
    ctx.moveTo(c2, shaftInnerTop);
    ctx.lineTo(c2, y + h - 8);
    ctx.stroke();
    ctx.restore();

    const carH = Math.min(112, Math.max(76, shaftInnerH * 0.62));
    const carW = w - 16;
    const carX = x + 8;
    const baseCarY = y + h - carH - 8;
    const carBounce = isMoving ? Math.sin(this.transitionProgress * Math.PI) * 14 : 0;
    const carY = baseCarY + (this.transitionDir === 'up' ? -carBounce : carBounce);

    ctx.save();
    const cabGlow = ctx.createRadialGradient(
      carX + carW * 0.5,
      carY + carH * 0.35,
      4,
      carX + carW * 0.5,
      carY + carH * 0.5,
      carH * 0.8,
    );
    cabGlow.addColorStop(0, '#FFF5C4');
    cabGlow.addColorStop(0.65, hexToRgba(arch.glowColor, 0.72));
    cabGlow.addColorStop(1, hexToRgba(arch.brass, 0.55));
    ctx.fillStyle = cabGlow;
    ctx.fillRect(carX + 2, carY + 2, carW - 4, carH - 4);

    const halfDoorW = (carW - 4) * 0.5 * (1 - doorOpen * 0.78);
    const drawBrassDoor = (dx: number): void => {
      if (halfDoorW <= 1) {
        return;
      }
      ctx.fillStyle = arch.brass;
      ctx.fillRect(dx, carY + 2, halfDoorW, carH - 4);
      ctx.strokeStyle = this.theme.ink;
      ctx.lineWidth = 1.3;
      ctx.strokeRect(dx, carY + 2, halfDoorW, carH - 4);

      if (halfDoorW > 10) {
        ctx.strokeStyle = hexToRgba(arch.brassHighlight, 0.7);
        ctx.lineWidth = 1;
        ctx.strokeRect(dx + 3, carY + 7, halfDoorW - 6, carH * 0.42);
        ctx.strokeRect(dx + 3, carY + carH * 0.54, halfDoorW - 6, carH * 0.38);
      }
    };
    drawBrassDoor(carX + 2);
    drawBrassDoor(carX + carW - 2 - halfDoorW);

    drawInkRoundedRect(ctx, carX, carY, carW, carH, 4, {
      strokeStyle: arch.brassHighlight,
      lineWidth: 2.2,
      wobble: 0.35,
      doublePass: false,
      seed: 604,
      boilFrame,
    });
    drawInkRoundedRect(ctx, carX, carY, carW, carH, 4, {
      strokeStyle: this.theme.ink,
      lineWidth: 1.5,
      wobble: 0.4,
      doublePass: false,
      seed: 605,
      boilFrame,
    });
    ctx.restore();
  }

  private drawFloorPlaque(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
  ): void {
    const spec = FLOORS[this.floorId];
    const { x, y, w, h } = this.geo.plaque;

    drawInkRoundedRect(ctx, x, y, w, h, 10, {
      fillStyle: hexToRgba(this.theme.surface, 0.94),
      strokeStyle: this.theme.ink,
      lineWidth: 1.8,
      washColor: this.theme.cobalt,
      washAlpha: 0.28,
      theme: this.theme,
      seed: 800 + this.floorId * 19,
      boilFrame,
    });

    const headline = `${spec.code} · ${spec.name.toUpperCase()} · ${spec.rangeLabel.toUpperCase()} REALIZED`;
    drawStenciledTag(ctx, x + 12, y + 19, headline, this.theme, {
      bgColor: hexToRgba(this.theme.cobalt, 0.16),
      textColor: this.theme.ink,
      borderColor: this.theme.cobalt,
      fontSize: this.geo.isCompact ? 8.6 : 10,
      paddingX: 7,
      paddingY: 3,
      dotColor: this.theme.cobalt,
    });

    ctx.save();
    ctx.font = `500 ${this.geo.isCompact ? 9.2 : 10.6}px ${MONO_FONT}`;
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
    ctx.fillText(tagline, x + 13, y + h - 14);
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
        };

    const items: DrawItem[] = [];

    for (const rt of this.npcRuntimes.values()) {
      const x = this.normToStageX(rt.normX);
      const y = this.laneToStageY(rt.lane, rt.laneJitter);
      const baseScale = scaleForPnl(rt.npc.realizedPnlUsd, this.floorId);
      const scale = Number((baseScale * LANE_SCALES[rt.lane]).toFixed(3));
      let bubbleAlpha = 0;
      if (rt.speechTimer > 0) {
        const elapsed = rt.speechDuration - rt.speechTimer;
        const fadeIn = clamp(elapsed / 0.3, 0, 1);
        const fadeOut = clamp(rt.speechTimer / 0.4, 0, 1);
        bubbleAlpha = Math.min(fadeIn, fadeOut);
      }
      const speech = bubbleAlpha > 0.02 ? formatNpcSpeech(rt.npc) : null;
      items.push({
        kind: 'npc',
        key: `npc:${rt.npc.wallet}`,
        rt,
        x,
        y,
        scale,
        bubbleText: speech !== null && speech.length > 0 ? speech : null,
        bubbleAlpha,
      });
    }

    for (const rt of this.playerRuntimes.values()) {
      const isSelf =
        this.selfSessionId !== null && rt.player.sessionId === this.selfSessionId;
      const x = this.normToStageX(rt.normX);
      const y = this.laneToStageY(rt.lane, rt.laneJitter);
      const baseScale = scaleForPnl(rt.player.realizedPnlUsd, rt.player.earnedFloor);
      const scale = Number((baseScale * LANE_SCALES[rt.lane]).toFixed(3));
      items.push({
        kind: 'player',
        key: `player:${rt.player.sessionId}`,
        rt,
        isSelf,
        x,
        y,
        scale,
      });
    }

    items.sort((a, b) => a.y - b.y);

    for (const item of items) {
      const isHovered = this.hoveredKey === item.key;
      const blink = item.rt.blinkDuration > 0 ? 1 : 0;
      const hasPenthouseLantern = this.floorId === 5;
      const lanternGlow = 0.8 + Math.sin(this.elapsedSeconds * 3.4 + item.x * 0.05) * 0.18;

      const shadowFactor = Math.max(0.45, 1 - item.rt.hopHeight * 0.014);
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(
        item.x,
        item.y + 3,
        22 * item.scale * shadowFactor,
        6.2 * item.scale * shadowFactor,
        0,
        0,
        Math.PI * 2,
      );
      ctx.fillStyle = hexToRgba(this.theme.arch.vignette, 0.18);
      ctx.fill();
      ctx.restore();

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

        const pnlPositive = npc.realizedPnlUsd >= 0;
        const pnlY = item.y + 27 * item.scale;
        drawStenciledTag(ctx, item.x, pnlY, formatSignedUsd(npc.realizedPnlUsd), this.theme, {
          align: 'center',
          fontSize: Math.max(7.6, 8.2 * item.scale),
          paddingX: 4.5,
          paddingY: 1.5,
          chamfer: 2,
          bgColor: pnlPositive ? '#E6F7F0' : '#FDEBEB',
          textColor: pnlPositive ? '#16654A' : '#9B2C35',
          borderColor: pnlPositive ? this.theme.verdigris : this.theme.vermilion,
        });

        if (npc.isSample) {
          drawStenciledTag(ctx, item.x, pnlY + 13.5 * item.scale, 'DEMO', this.theme, {
            align: 'center',
            bgColor: '#FEF3C7',
            textColor: '#92400E',
            borderColor: '#D97706',
            fontSize: 7.4,
            paddingX: 4,
            paddingY: 1.5,
            chamfer: 2,
            bold: true,
          });
        }

        this.hitRegions.push({
          key: item.key,
          rect: {
            x: item.x - 28 * item.scale,
            y: item.y - 72 * item.scale - item.rt.hopHeight * item.scale,
            w: 56 * item.scale,
            h: 92 * item.scale,
          },
          target: { kind: 'npc', npc },
        });
      } else {
        const { player } = item.rt;
        const mood = item.rt.moodOverride ?? player.mood;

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
          },
          this.theme,
        );

        const pnlPositive = player.realizedPnlUsd >= 0;
        const pnlY = item.y + 27 * item.scale;
        drawStenciledTag(
          ctx,
          item.x,
          pnlY,
          item.isSelf ? `YOU · ${formatSignedUsd(player.realizedPnlUsd)}` : formatSignedUsd(player.realizedPnlUsd),
          this.theme,
          {
            align: 'center',
            fontSize: Math.max(7.8, 8.4 * item.scale),
            paddingX: 5,
            paddingY: 1.8,
            chamfer: 2.2,
            bgColor: item.isSelf
              ? this.theme.cobalt
              : pnlPositive
                ? '#E6F7F0'
                : '#FDEBEB',
            textColor: item.isSelf
              ? contrastInkFor(this.theme.cobalt, this.theme)
              : pnlPositive
                ? '#16654A'
                : '#9B2C35',
            borderColor: item.isSelf
              ? this.theme.ink
              : pnlPositive
                ? this.theme.verdigris
                : this.theme.vermilion,
          },
        );

        this.hitRegions.push({
          key: item.key,
          rect: {
            x: item.x - 28 * item.scale,
            y: item.y - 74 * item.scale - item.rt.hopHeight * item.scale,
            w: 56 * item.scale,
            h: 94 * item.scale,
          },
          target: { kind: 'player', player, isSelf: item.isSelf },
        });
      }
    }

    const minBubbleY = this.geo.plaque.y + this.geo.plaque.h + 52;
    for (const item of items) {
      if (item.kind !== 'npc' || item.bubbleText === null) {
        continue;
      }
      const tailSide =
        item.x < this.geo.walkMinX + 95
          ? 'left'
          : item.x > this.geo.walkMaxX - 95
            ? 'right'
            : 'center';
      const bubbleY = item.y - (88 + item.rt.hopHeight) * item.scale;

      drawSpeechBubble(
        ctx,
        item.x,
        Math.max(minBubbleY, bubbleY),
        item.bubbleText,
        this.theme,
        item.rt.npc.accentColor,
        {
          alpha: item.bubbleAlpha,
          tailSide,
          boilFrame,
          seed: item.rt.npc.seed,
          maxWidth: this.geo.isCompact ? 186 : 236,
        },
      );
    }
  }

  private drawForegroundAtmosphere(ctx: CanvasRenderingContext2D): void {
    const { width, height, deckY, roomLeft, roomWidth } = this.geo;
    const arch = this.theme.arch;

    if (this.floorId === 1) {
      const poolCount = this.geo.isCompact ? 3 : 4;
      for (let i = 0; i < poolCount; i += 1) {
        const px = roomLeft + roomWidth * ((i + 0.5) / poolCount);
        const py = deckY + this.geo.deckHeight * 0.42;
        const pool = ctx.createRadialGradient(px, py, 8, px, py, 108);
        pool.addColorStop(0, hexToRgba(arch.glowColor, 0.16));
        pool.addColorStop(1, hexToRgba(arch.glowColor, 0));
        ctx.fillStyle = pool;
        ctx.beginPath();
        ctx.ellipse(px, py, 108, 42, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (this.floorId === 2) {
      ctx.save();
      for (let i = 0; i < 3; i += 1) {
        const sx = roomLeft + roomWidth * (0.2 + i * 0.28);
        const beamGrad = ctx.createLinearGradient(sx, 80, sx + 140, height);
        beamGrad.addColorStop(0, hexToRgba(arch.glowColor, 0.18));
        beamGrad.addColorStop(0.75, hexToRgba(arch.glowColor, 0.05));
        beamGrad.addColorStop(1, hexToRgba(arch.glowColor, 0));
        ctx.fillStyle = beamGrad;
        ctx.beginPath();
        ctx.moveTo(sx, 74);
        ctx.lineTo(sx + 68, 74);
        ctx.lineTo(sx + 210, height);
        ctx.lineTo(sx + 104, height);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    } else if (this.floorId === 5) {
      const moteShift = this.parallaxX * 5;
      ctx.save();
      for (const mote of this.motes) {
        const mx =
          mote.x * width +
          Math.sin(this.elapsedSeconds * 1.1 + mote.phase) * mote.swayAmp +
          moteShift;
        const my = mote.y * height;
        const twinkle = 0.55 + 0.45 * Math.sin(this.elapsedSeconds * 2.8 + mote.phase);

        ctx.fillStyle = hexToRgba(this.theme.gold, mote.alpha * twinkle);
        ctx.beginPath();
        ctx.arc(mx, my, mote.radius, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = hexToRgba('#FFFDF2', mote.alpha * twinkle * 0.82);
        ctx.beginPath();
        ctx.arc(mx - mote.radius * 0.25, my - mote.radius * 0.25, mote.radius * 0.42, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    const vig = ctx.createRadialGradient(
      width * 0.5,
      height * 0.48,
      Math.min(width, height) * 0.34,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.74,
    );
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, hexToRgba(arch.vignette, this.floorId === 1 ? 0.22 : 0.13));
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);
  }
}
