import {
  FLOORS,
  FLOOR_IDS,
  formatRoiPct,
  formatSignedUsd,
  formatUsd,
  type CameraViewMode,
  type CritterMood,
  type FloorId,
  type FloorStats,
  type LocalAvatar,
  type NpcTrader,
  type TokenSpotlightResponse,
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
  | { readonly kind: 'self'; readonly avatar: LocalAvatar }
  | { readonly kind: 'floor'; readonly floorId: FloorId; readonly stats: FloorStats | null }
  | { readonly kind: 'token'; readonly tokenAddress: string; readonly symbol: string };

export interface StageCallbacks {
  readonly onHover: (
    target: StageInspectTarget | null,
    clientX: number,
    clientY: number,
  ) => void;
  readonly onSelectNpc: (npc: NpcTrader) => void;
  readonly onSelectSelf: (avatar: LocalAvatar) => void;
  readonly onEnterFloor: (floorId: FloorId) => void;
  readonly onSelectToken: (tokenAddress: string, symbol: string) => void;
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
  readonly pedestalSlot?: 0 | 1 | 2;
}

type AmbientPropKind = 'bell' | 'kettle' | 'boiler' | 'desk' | 'telescope';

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

interface MiniCritterRuntime extends AvatarMotion {
  readonly id: string;
  readonly species: NpcTrader['species'];
  readonly accentColor: string;
  readonly mood: CritterMood;
  readonly seed: number;
  readonly tokenAddress: string;
  readonly wallet: string;
  readonly role: CritterRole;
  readonly isSelf: boolean;
  pauseTimer: number;
  wanderSpeed: number;
}

interface CameraZoomState {
  readonly from: CameraViewMode;
  readonly to: CameraViewMode;
  readonly floorId: FloorId;
  progress: number;
}

interface PendingAvatarRide {
  readonly targetFloor: FloorId;
  elapsed: number;
  readonly duration: number;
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

interface TowerGeometry {
  readonly building: Rect;
  readonly roofApexY: number;
  readonly roofHeight: number;
  readonly shaft: Rect;
  readonly roomLeft: number;
  readonly roomRight: number;
  readonly roomWidth: number;
  readonly groundY: number;
  readonly bands: Readonly<Record<FloorId, Rect>>;
  readonly floorOrder: readonly FloorId[];
}

interface TickerEntry {
  readonly tokenAddress: string;
  readonly cleanSymbol: string;
  readonly symbol: string;
  readonly changeText: string;
  readonly isUp: boolean;
  readonly volText: string;
}

const MAX_STAGE_NPCS = 10;
const TOWER_MINI_NPCS_PER_FLOOR = 6;
const NPC_SPEECH_DURATION_SEC = 5.4;
const FLOOR_TRANSITION_SEC = 0.62;
const CAMERA_ZOOM_SEC = 0.6;
const ELEVATOR_RIDE_SEC = 0.46;
const LOCAL_MOVE_SPEED = 0.27;
const HOP_INITIAL_VEL = 235;
const HOP_GRAVITY = 780;
const LANE_SCALES: readonly [number, number, number] = [0.9, 0.99, 1.07] as const;
const TOWER_FLOOR_ORDER: readonly FloorId[] = [5, 4, 3, 2, 1] as const;

const FALLBACK_TICKER: readonly TickerEntry[] = [
  {
    tokenAddress: 'So11111111111111111111111111111111111111112',
    cleanSymbol: 'SOL',
    symbol: '$SOL',
    changeText: '+4.8%',
    isUp: true,
    volText: 'VOL $48.2M',
  },
  {
    tokenAddress: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    cleanSymbol: 'BONK',
    symbol: '$BONK',
    changeText: '+12.4%',
    isUp: true,
    volText: 'VOL $9.6M',
  },
  {
    tokenAddress: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
    cleanSymbol: 'WIF',
    symbol: '$WIF',
    changeText: '-2.1%',
    isUp: false,
    volText: 'VOL $6.4M',
  },
  {
    tokenAddress: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    cleanSymbol: 'JUP',
    symbol: '$JUP',
    changeText: '+7.9%',
    isUp: true,
    volText: 'VOL $14.1M',
  },
  {
    tokenAddress: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr',
    cleanSymbol: 'POPCAT',
    symbol: '$POPCAT',
    changeText: '+18.6%',
    isUp: true,
    volText: 'VOL $5.3M',
  },
] as const;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutCubic(t: number): number {
  const c = clamp(t, 0, 1);
  return 1 - (1 - c) * (1 - c) * (1 - c);
}

function easeInOutCubic(t: number): number {
  const c = clamp(t, 0, 1);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

function pointInRect(x: number, y: number, rect: Rect): boolean {
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
}

function cleanTokenSymbol(raw: string): string {
  const stripped = raw.replace(/^\$/, '').trim().toUpperCase();
  return stripped.length > 0 ? stripped : 'SOL';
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

function computeTowerGeometry(width: number, height: number): TowerGeometry {
  const isCompact = width < 680;
  const maxW = Math.min(1080, width - (isCompact ? 22 : 48));
  const buildingW = isCompact ? maxW : clamp(width * 0.76, Math.min(520, maxW), maxW);
  const buildingX = Math.round((width - buildingW) * 0.5);

  const roofApexY = isCompact ? 126 : 132;
  const bottomY = Math.max(roofApexY + 280, height - (isCompact ? 30 : 46));
  const totalH = bottomY - roofApexY;
  const roofHeight = clamp(totalH * 0.095, 32, 58);
  const buildingY = Math.round(roofApexY + roofHeight);
  const buildingH = Math.max(240, bottomY - buildingY);

  const shaftW = isCompact ? 34 : clamp(Math.round(buildingW * 0.072), 54, 72);
  const shaftX = buildingX + 6;
  const shaft: Rect = {
    x: shaftX,
    y: buildingY + 4,
    w: shaftW,
    h: buildingH - 8,
  };
  const roomLeft = shaft.x + shaft.w + 4;
  const roomRight = buildingX + buildingW - 6;
  const roomWidth = Math.max(120, roomRight - roomLeft);

  const bandH = buildingH / 5;
  const bandsRecord: Record<FloorId, Rect> = {
    5: { x: buildingX + 4, y: buildingY, w: buildingW - 8, h: bandH },
    4: { x: buildingX + 4, y: buildingY + bandH, w: buildingW - 8, h: bandH },
    3: { x: buildingX + 4, y: buildingY + bandH * 2, w: buildingW - 8, h: bandH },
    2: { x: buildingX + 4, y: buildingY + bandH * 3, w: buildingW - 8, h: bandH },
    1: { x: buildingX + 4, y: buildingY + bandH * 4, w: buildingW - 8, h: bandH },
  };

  return {
    building: { x: buildingX, y: buildingY, w: buildingW, h: buildingH },
    roofApexY,
    roofHeight,
    shaft,
    roomLeft,
    roomRight,
    roomWidth,
    groundY: bandsRecord[1].y,
    bands: bandsRecord,
    floorOrder: TOWER_FLOOR_ORDER,
  };
}

export class TowerStage {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly callbacks: StageCallbacks;

  private viewMode: CameraViewMode = 'tower';
  private floorId: FloorId = 5;
  private theme: ThemePalette = getFloorTheme(5);
  private dialFloor = 5;
  private towerCabFloor = 5;
  private towerCabTargetFloor: FloorId = 5;
  private hoveredTowerFloor: FloorId | null = null;
  private zoomState: CameraZoomState | null = null;
  private pendingAvatarRide: PendingAvatarRide | null = null;

  private dpr = 1;
  private width = 960;
  private height = 540;
  private geo: StageGeometry = computeGeometry(960, 540);
  private towerGeo: TowerGeometry = computeTowerGeometry(960, 540);

  private elapsedSeconds = 0;
  private lastFrameMs = 0;
  private rafId: number | null = null;
  private running = false;
  private destroyed = false;

  private transitionDir: 'up' | 'down' | null = null;
  private transitionProgress = 1;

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
  private readonly towerMiniNpcsByFloor = new Map<FloorId, MiniCritterRuntime[]>();
  private floorStats: Readonly<Record<FloorId, FloorStats>> | null = null;
  private trendingPools: readonly TrendingPoolSummary[] = [];
  private spotlight: TokenSpotlightResponse | null = null;

  private localAvatar: LocalAvatar | null = null;
  private localMotion: AvatarMotion | null = null;
  private localMiniMotion: MiniCritterRuntime | null = null;
  private localDropHighlightTimer = 0;
  private localDropBouncePending = false;
  private localKeys: { left: boolean; right: boolean } = { left: false, right: false };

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

  public setViewMode(mode: CameraViewMode, targetFloor?: FloorId): void {
    const floor = targetFloor ?? this.floorId;
    const floorChanged = floor !== this.floorId;
    if (floorChanged) {
      this.floorId = floor;
      this.theme = getFloorTheme(floor);
      this.dialFloor = floor;
      this.transitionDir = null;
      this.transitionProgress = 1;
      this.rebuildNpcRuntimes(this.npcsByFloor.get(floor) ?? []);
    }

    if (mode === this.viewMode) {
      if (mode === 'tower') {
        this.towerCabTargetFloor = floor;
      }
      if (this.zoomState !== null && this.zoomState.to === mode && this.zoomState.floorId === floor) {
        return;
      }
      if (this.zoomState === null) {
        return;
      }
    }

    this.pendingAvatarRide = null;
    const previousMode = this.viewMode;
    this.viewMode = mode;
    this.towerCabTargetFloor = floor;
    if (mode === 'tower') {
      this.towerCabFloor = floor;
    }
    this.zoomState = {
      from: previousMode,
      to: mode,
      floorId: floor,
      progress: 0,
    };
    this.hoveredTowerFloor = null;
    this.clearHover();
  }

  public getViewMode(): CameraViewMode {
    return this.viewMode;
  }

  public setFloor(floorId: FloorId, transition: 'up' | 'down' | null = null): void {
    const changed = floorId !== this.floorId;
    this.floorId = floorId;
    this.theme = getFloorTheme(floorId);
    this.towerCabTargetFloor = floorId;

    if (this.viewMode === 'floor') {
      if (transition !== null) {
        this.transitionDir = transition;
        this.transitionProgress = 0;
      } else if (changed) {
        this.transitionDir = null;
        this.transitionProgress = 1;
        this.dialFloor = floorId;
      }
    } else {
      this.transitionDir = null;
      this.transitionProgress = 1;
      this.dialFloor = floorId;
    }

    if (changed) {
      this.rebuildNpcRuntimes(this.npcsByFloor.get(floorId) ?? []);
      this.npcSpeechCooldown = 0.85;
      this.clearHover();
    }
  }

  public setNpcs(floorId: FloorId, npcs: readonly NpcTrader[]): void {
    this.npcsByFloor.set(floorId, npcs);
    this.rebuildTowerMiniNpcs(floorId);
    if (floorId === this.floorId) {
      this.rebuildNpcRuntimes(npcs);
    }
  }

  public setFloorStats(stats: Readonly<Record<FloorId, FloorStats>>): void {
    this.floorStats = stats;
  }

  public setTrendingPools(pools: readonly TrendingPoolSummary[]): void {
    this.trendingPools = pools;
  }

  public setSpotlight(spotlight: TokenSpotlightResponse | null): void {
    this.spotlight = spotlight;
    this.rebuildNpcRuntimes(this.npcsByFloor.get(this.floorId) ?? []);
    for (const fid of FLOOR_IDS) {
      this.rebuildTowerMiniNpcs(fid);
    }
  }

  public setLocalAvatar(avatar: LocalAvatar | null, animateDrop = false): void {
    this.localAvatar = avatar;
    if (avatar === null) {
      this.localMotion = null;
      this.localMiniMotion = null;
      this.localDropHighlightTimer = 0;
      this.localDropBouncePending = false;
      this.pendingAvatarRide = null;
      this.clearHover();
      return;
    }

    if (this.localMotion === null || animateDrop) {
      const motion = createMotion(0.24, avatar.seed, 1);
      motion.facing = 1;
      motion.laneJitter = 8;
      this.localMotion = motion;
    }

    const miniBase = createMotion(0.42, avatar.seed ^ 0x33a1, 1);
    miniBase.facing = 1;
    this.localMiniMotion = {
      ...miniBase,
      id: `self:${avatar.wallet}`,
      species: avatar.species,
      accentColor: avatar.accentColor,
      mood: avatar.mood,
      seed: avatar.seed,
      tokenAddress: '',
      wallet: avatar.wallet,
      role: 'keeper',
      isSelf: true,
      pauseTimer: 1.1,
      wanderSpeed: 0.048,
    };

    if (animateDrop) {
      if (this.viewMode === 'tower') {
        this.towerCabTargetFloor = avatar.earnedFloor;
        this.pendingAvatarRide = {
          targetFloor: avatar.earnedFloor,
          elapsed: 0,
          duration: ELEVATOR_RIDE_SEC,
        };
        this.localDropBouncePending = true;
      } else {
        const prevFloor = this.floorId;
        const dir: 'up' | 'down' | null =
          avatar.earnedFloor > prevFloor
            ? 'up'
            : avatar.earnedFloor < prevFloor
              ? 'down'
              : null;
        this.setFloor(avatar.earnedFloor, dir);
        this.applyLocalDropBounce();
      }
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

  public setLocalKeys(keys: { readonly left: boolean; readonly right: boolean }): void {
    this.localKeys = { left: keys.left, right: keys.right };
  }

  public localHop(): void {
    if (this.localMotion !== null) {
      this.applyHop(this.localMotion);
    }
    if (this.localMiniMotion !== null) {
      this.applyHop(this.localMiniMotion);
    }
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

  private applyLocalDropBounce(): void {
    if (this.localMotion === null) {
      return;
    }
    this.localMotion.hopHeight = 50;
    this.localMotion.hopVel = 104;
    this.localMotion.moodOverride = 'celebrate';
    this.localMotion.moodOverrideTimer = 1.75;
    this.localDropHighlightTimer = 1.35;
    this.localDropBouncePending = false;
  }

  private applyHop(motion: AvatarMotion): void {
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

  private getSpotlightTradersForFloor(floorId: FloorId): readonly NpcTrader[] {
    if (this.spotlight === null) {
      return [];
    }
    return this.spotlight.traders.filter((t) => t.floorId === floorId);
  }

  private rebuildNpcRuntimes(npcs: readonly NpcTrader[]): void {
    const visibleNpcs: NpcTrader[] = [];
    const spotlightOnFloor = this.getSpotlightTradersForFloor(this.floorId);

    if (spotlightOnFloor.length > 0) {
      const seen = new Set<string>();
      for (const trader of spotlightOnFloor.slice(0, MAX_STAGE_NPCS)) {
        visibleNpcs.push(trader);
        seen.add(trader.wallet);
      }
      if (visibleNpcs.length < MAX_STAGE_NPCS && npcs.length > 0) {
        const offset = (this.crowdOffsetByFloor.get(this.floorId) ?? 0) % npcs.length;
        const maxTotal = Math.min(MAX_STAGE_NPCS, spotlightOnFloor.length + 4);
        for (let i = 0; i < npcs.length && visibleNpcs.length < maxTotal; i += 1) {
          const npc = npcs[(offset + i) % npcs.length];
          if (npc && !seen.has(npc.wallet)) {
            visibleNpcs.push(npc);
            seen.add(npc.wallet);
          }
        }
      }
    } else if (npcs.length <= MAX_STAGE_NPCS) {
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

  private rebuildTowerMiniNpcs(floorId: FloorId): void {
    const floorNpcs = this.npcsByFloor.get(floorId) ?? [];
    const spotlightOnFloor = this.getSpotlightTradersForFloor(floorId);
    const chosen: NpcTrader[] = [];
    const seen = new Set<string>();

    for (const trader of spotlightOnFloor.slice(0, TOWER_MINI_NPCS_PER_FLOOR)) {
      chosen.push(trader);
      seen.add(trader.wallet);
    }
    for (const npc of floorNpcs) {
      if (chosen.length >= TOWER_MINI_NPCS_PER_FLOOR) {
        break;
      }
      if (!seen.has(npc.wallet)) {
        chosen.push(npc);
        seen.add(npc.wallet);
      }
    }

    const existingList = this.towerMiniNpcsByFloor.get(floorId) ?? [];
    const existingMap = new Map<string, MiniCritterRuntime>();
    for (const item of existingList) {
      existingMap.set(item.wallet, item);
    }

    const nextList: MiniCritterRuntime[] = [];
    const count = Math.max(1, chosen.length);
    for (let i = 0; i < chosen.length; i += 1) {
      const npc = chosen[i]!;
      const prev = existingMap.get(npc.wallet);
      if (prev !== undefined) {
        nextList.push(prev);
        continue;
      }
      const rng = mulberry32(hashSeed((npc.seed ^ (floorId * 7919)) >>> 0));
      const slotCenter = (i + 0.5) / count;
      const startNormX = clamp(0.08 + slotCenter * 0.84 + (rng() - 0.5) * 0.08, 0.07, 0.93);
      const motion = createMotion(startNormX, npc.seed ^ floorId, (i % 3) as DepthLane);
      nextList.push({
        ...motion,
        id: `mini:${floorId}:${npc.wallet}`,
        species: npc.species,
        accentColor: npc.accentColor,
        mood: npc.mood,
        seed: npc.seed,
        tokenAddress: npc.tokenAddress,
        wallet: npc.wallet,
        role: roleForFloorAndSeed(floorId, npc.seed),
        isSelf: false,
        pauseTimer: 0.6 + rng() * 2.8,
        wanderSpeed: 0.032 + rng() * 0.028,
      });
    }

    this.towerMiniNpcsByFloor.set(floorId, nextList);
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
    this.towerGeo = computeTowerGeometry(nextW, nextH);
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

    if (this.viewMode === 'floor' && this.zoomState === null && this.floorId === 2) {
      this.brushReedsAt(this.pointerX, this.pointerY, false);
    }
    this.updateHoverFromPointer(true);
  };

  private readonly handlePointerLeave = (): void => {
    this.pointerInside = false;
    this.pointerX = -1;
    this.pointerY = -1;
    this.hoveredTowerFloor = null;
    if (this.pendingAvatarRide === null) {
      this.towerCabTargetFloor = this.localAvatar?.earnedFloor ?? this.floorId;
    }
    this.clearHover();
  };

  private readonly handleClick = (event: MouseEvent): void => {
    if (this.zoomState !== null) {
      return;
    }
    const rect = this.canvas.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;

    const hit = this.hitTest(px, py);
    if (hit !== null) {
      switch (hit.target.kind) {
        case 'npc': {
          const npcRt = this.npcRuntimes.get(hit.target.npc.wallet);
          if (npcRt !== undefined) {
            this.applyHop(npcRt);
          }
          this.callbacks.onSelectNpc(hit.target.npc);
          return;
        }
        case 'self': {
          if (this.localMotion !== null) {
            this.applyHop(this.localMotion);
          }
          this.callbacks.onSelectSelf(hit.target.avatar);
          return;
        }
        case 'floor': {
          const targetFloor = hit.target.floorId;
          this.setViewMode('floor', targetFloor);
          this.callbacks.onEnterFloor(targetFloor);
          return;
        }
        case 'token': {
          if (hit.pedestalSlot !== undefined) {
            this.pedestalPulseTimers[hit.pedestalSlot] = 1.0;
            this.callbacks.onAmbientInteract?.(5 + hit.pedestalSlot);
          }
          this.callbacks.onSelectToken(hit.target.tokenAddress, hit.target.symbol);
          return;
        }
      }
    }

    if (this.viewMode === 'floor') {
      const ambientHit = this.hitTestAmbient(px, py);
      if (ambientHit !== null) {
        this.triggerAmbientProp(ambientHit);
        return;
      }

      if (this.floorId === 2) {
        this.brushReedsAt(px, py, true);
      }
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
    if (!this.pointerInside || this.zoomState !== null) {
      return;
    }
    const hit = this.hitTest(this.pointerX, this.pointerY);
    if (hit !== null) {
      this.canvas.style.cursor = 'pointer';
      if (hit.target.kind === 'floor') {
        this.hoveredTowerFloor = hit.target.floorId;
        if (this.pendingAvatarRide === null) {
          this.towerCabTargetFloor = hit.target.floorId;
        }
      } else {
        this.hoveredTowerFloor = null;
      }
      if (hit.key !== this.hoveredKey || pointerMoved) {
        this.hoveredKey = hit.key;
        this.hoveredTarget = hit.target;
        this.callbacks.onHover(hit.target, this.pointerClientX, this.pointerClientY);
      }
      return;
    }

    this.hoveredTowerFloor = null;
    if (this.viewMode === 'tower' && this.pendingAvatarRide === null) {
      this.towerCabTargetFloor = this.localAvatar?.earnedFloor ?? this.floorId;
    }

    const overAmbient =
      this.viewMode === 'floor' &&
      (this.hitTestAmbient(this.pointerX, this.pointerY) !== null ||
        (this.floorId === 2 && this.findReedAt(this.pointerX, this.pointerY) !== null));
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

    this.update(dt);
    this.render();

    this.rafId = requestAnimationFrame(this.tick);
  };

  private update(dt: number): void {
    if (this.pendingAvatarRide !== null) {
      this.towerCabTargetFloor = this.pendingAvatarRide.targetFloor;
      this.pendingAvatarRide.elapsed += dt;
      const cabClose = Math.abs(this.towerCabFloor - this.pendingAvatarRide.targetFloor) < 0.09;
      if (this.pendingAvatarRide.elapsed >= this.pendingAvatarRide.duration && cabClose) {
        const target = this.pendingAvatarRide.targetFloor;
        this.pendingAvatarRide = null;
        this.setViewMode('floor', target);
        this.callbacks.onEnterFloor(target);
      }
    }

    if (this.zoomState !== null) {
      this.zoomState.progress = Math.min(1, this.zoomState.progress + dt / CAMERA_ZOOM_SEC);
      if (this.zoomState.progress >= 1) {
        const finishedTo = this.zoomState.to;
        this.zoomState = null;
        if (finishedTo === 'floor' && this.localDropBouncePending) {
          this.applyLocalDropBounce();
        }
      }
    }

    if (this.transitionProgress < 1) {
      this.transitionProgress = Math.min(1, this.transitionProgress + dt / FLOOR_TRANSITION_SEC);
      if (this.transitionProgress >= 1) {
        this.transitionDir = null;
      }
    }

    this.dialFloor += (this.floorId - this.dialFloor) * Math.min(1, dt * 7.5);
    const cabLerpRate = this.pendingAvatarRide !== null ? 9.5 : 8.0;
    this.towerCabFloor += (this.towerCabTargetFloor - this.towerCabFloor) * Math.min(1, dt * cabLerpRate);

    let targetParallax = 0;
    if (this.pointerInside && this.width > 0) {
      targetParallax = (this.pointerX / this.width - 0.5) * 2;
    } else if (this.localMotion !== null && this.viewMode === 'floor') {
      targetParallax = (this.localMotion.normX - 0.5) * 1.4;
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

    const needTowerAnim = this.viewMode === 'tower' || this.zoomState !== null;
    if (needTowerAnim || this.floorId === 1) {
      for (const drop of this.rain) {
        drop.x -= drop.speed * 0.16 * dt;
        drop.y += drop.speed * dt;
        if (drop.y > 1.05 || drop.x < -0.05) {
          drop.y = -0.08;
          drop.x = (drop.x + 1.18) % 1.12;
        }
      }
    }

    if (this.viewMode === 'floor' && this.floorId === 2) {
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

    if (needTowerAnim || this.floorId === 5) {
      for (const mote of this.motes) {
        mote.y -= mote.speedY * dt;
        if (mote.y < -0.06) {
          mote.y = 1.04;
        }
      }
    }

    this.updateNpcs(dt);
    this.updateLocalAvatar(dt);
    if (needTowerAnim) {
      this.updateTowerMiniCritters(dt);
    }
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
            this.applyHop(rt);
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

    if (list.length > 0 && this.viewMode === 'floor') {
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
    const spotlightWallets = this.getSpotlightWalletSet(this.floorId);
    for (let attempt = 0; attempt < list.length; attempt += 1) {
      const idx = (this.npcSpeechCursor + attempt) % list.length;
      const candidate = list[idx]!;
      if (
        this.spotlight !== null &&
        !spotlightWallets.has(candidate.npc.wallet) &&
        candidate.npc.tokenAddress !== this.spotlight.tokenAddress
      ) {
        continue;
      }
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

  private getSpotlightWalletSet(floorId: FloorId): Set<string> {
    const set = new Set<string>();
    if (this.spotlight === null) {
      return set;
    }
    for (const trader of this.spotlight.traders) {
      if (trader.floorId === floorId) {
        set.add(trader.wallet);
      }
    }
    return set;
  }

  private updateLocalAvatar(dt: number): void {
    if (this.localAvatar === null || this.localMotion === null) {
      return;
    }
    if (this.localDropHighlightTimer > 0) {
      this.localDropHighlightTimer = Math.max(0, this.localDropHighlightTimer - dt);
    }

    let vxNorm = 0;
    if (this.viewMode === 'floor' && this.zoomState === null) {
      const dir = (this.localKeys.right ? 1 : 0) - (this.localKeys.left ? 1 : 0);
      if (dir !== 0) {
        const prevX = this.localMotion.normX;
        this.localMotion.normX = clamp(
          this.localMotion.normX + dir * LOCAL_MOVE_SPEED * dt,
          0.04,
          0.96,
        );
        this.localMotion.targetNormX = this.localMotion.normX;
        this.localMotion.facing = dir > 0 ? 1 : -1;
        vxNorm = (this.localMotion.normX - prevX) / dt;
      }
    }
    this.updateCommonMotion(this.localMotion, dt, vxNorm);
  }

  private updateSingleMiniCritter(rt: MiniCritterRuntime, floorId: FloorId, dt: number): void {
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
          hashSeed((rt.seed ^ Math.round(this.elapsedSeconds * 83) ^ (floorId * 131)) >>> 0),
        );
        if (rng() < 0.16 && floorId >= 2) {
          this.applyHop(rt);
          rt.pauseTimer = 1.6 + rng() * 2.4;
        } else {
          const delta = (rng() - 0.5) * 0.34;
          rt.targetNormX = clamp(rt.normX + delta, 0.07, 0.93);
          rt.pauseTimer = 1.8 + rng() * 3.4;
        }
      }
    }
    this.updateCommonMotion(rt, dt, vxNorm);
  }

  private updateTowerMiniCritters(dt: number): void {
    for (const fid of FLOOR_IDS) {
      const list = this.towerMiniNpcsByFloor.get(fid);
      if (list !== undefined) {
        for (const rt of list) {
          this.updateSingleMiniCritter(rt, fid, dt);
        }
      }
    }
    if (this.localAvatar !== null && this.localMiniMotion !== null) {
      this.updateSingleMiniCritter(this.localMiniMotion, this.localAvatar.earnedFloor, dt);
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

    this.ambientHitRegions = [];
    this.hitRegions = [];

    if (this.zoomState !== null) {
      const rawT = easeInOutCubic(this.zoomState.progress);
      const zoomT = this.zoomState.to === 'floor' ? rawT : 1 - rawT;
      const band = this.towerGeo.bands[this.zoomState.floorId];
      const bandCx = band.x + band.w * 0.5;
      const bandCy = band.y + band.h * 0.5;
      const vpCx = this.width * 0.5;
      const vpCy = this.height * 0.5;
      const scaleX = this.width / Math.max(1, band.w);
      const scaleY = this.height / Math.max(1, band.h);
      const maxScale = Math.min(scaleX, scaleY) * 1.12;

      const towerAlpha = clamp(1 - (zoomT - 0.16) / 0.58, 0, 1);
      const floorAlpha = clamp((zoomT - 0.2) / 0.56, 0, 1);

      if (towerAlpha > 0.01) {
        const towerScale = lerp(1, maxScale, zoomT);
        const focusX = lerp(bandCx, vpCx, zoomT);
        const focusY = lerp(bandCy, vpCy, zoomT);
        ctx.save();
        ctx.globalAlpha = towerAlpha;
        ctx.translate(focusX, focusY);
        ctx.scale(towerScale, towerScale);
        ctx.translate(-bandCx, -bandCy);
        this.renderTowerView(ctx, boilFrame, false);
        ctx.restore();
      }

      if (floorAlpha > 0.01) {
        const minFloorScale = clamp(band.w / Math.max(1, this.width), 0.52, 0.84);
        const floorScale = lerp(minFloorScale, 1, zoomT);
        const originX = lerp(bandCx, vpCx, zoomT);
        const originY = lerp(bandCy, vpCy, zoomT);
        ctx.save();
        ctx.globalAlpha = floorAlpha;
        ctx.translate(originX, originY);
        ctx.scale(floorScale, floorScale);
        ctx.translate(-vpCx, -vpCy);
        this.renderFloorView(ctx, boilFrame, false);
        ctx.restore();
      }
    } else if (this.viewMode === 'tower') {
      this.renderTowerView(ctx, boilFrame, true);
    } else {
      this.renderFloorView(ctx, boilFrame, true);
    }

    ctx.restore();

    if (this.pointerInside && this.zoomState === null) {
      this.updateHoverFromPointer(false);
    }
  }

  private renderFloorView(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
    collectHits: boolean,
  ): void {
    this.drawPaperBase(ctx, this.theme);

    let slideY = 0;
    if (this.transitionDir !== null && this.transitionProgress < 1) {
      const eased = easeOutCubic(this.transitionProgress);
      const travel = this.height * 0.2;
      slideY = this.transitionDir === 'up' ? -(1 - eased) * travel : (1 - eased) * travel;
    }

    ctx.save();
    ctx.translate(0, slideY);

    if (!collectHits) {
      const prevHits = this.hitRegions;
      const prevAmb = this.ambientHitRegions;
      this.hitRegions = [];
      this.ambientHitRegions = [];
      this.drawFloorArchitecture(ctx, boilFrame);
      this.drawPerspectiveFloor(ctx, boilFrame);
      this.drawMidgroundProps(ctx, boilFrame);
      this.drawElevatorCar(ctx, boilFrame);
      this.drawFloorPlaque(ctx, boilFrame);
      this.drawAvatarsAndBubbles(ctx, boilFrame);
      this.drawForegroundAtmosphere(ctx);
      this.hitRegions = prevHits;
      this.ambientHitRegions = prevAmb;
    } else {
      this.drawFloorArchitecture(ctx, boilFrame);
      this.drawPerspectiveFloor(ctx, boilFrame);
      this.drawMidgroundProps(ctx, boilFrame);
      this.drawElevatorCar(ctx, boilFrame);
      this.drawFloorPlaque(ctx, boilFrame);
      this.drawAvatarsAndBubbles(ctx, boilFrame);
      this.drawForegroundAtmosphere(ctx);
    }

    ctx.restore();
  }

  private renderTowerView(
    ctx: CanvasRenderingContext2D,
    boilFrame: BoilFrame,
    collectHits: boolean,
  ): void {
    const towerTheme = getFloorTheme(3);
    this.drawTowerSkyAndBackdrop(ctx, towerTheme, boilFrame);
    this.drawTowerRoofCrown(ctx, towerTheme, boilFrame);
    this.drawTowerShellAndFloors(ctx, towerTheme, boilFrame, collectHits);
    this.drawTowerElevatorShaft(ctx, towerTheme, boilFrame);
  }

  private drawTowerSkyAndBackdrop(
    ctx: CanvasRenderingContext2D,
    towerTheme: ThemePalette,
    boilFrame: BoilFrame,
  ): void {
    const { width, height } = this;
    const { groundY, building, roofApexY } = this.towerGeo;
    const farShift = this.parallaxX * -10;
    const midShift = this.parallaxX * -4;

    const skyGrad = ctx.createLinearGradient(0, 0, 0, groundY);
    skyGrad.addColorStop(0, '#DFECFA');
    skyGrad.addColorStop(0.45, '#EFF4F8');
    skyGrad.addColorStop(0.84, '#F8F2E6');
    skyGrad.addColorStop(1, '#F3E8D4');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, width, groundY + 4);

    const pattern = createPaperPattern(ctx, towerTheme);
    if (pattern !== null) {
      ctx.save();
      ctx.globalAlpha = 0.28;
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    const sunX = clamp(building.x + building.w * 0.84 + farShift, width * 0.65, width - 64);
    const sunY = Math.max(82, roofApexY + 12);
    const sunR = clamp(Math.min(width, height) * 0.12, 54, 96);
    drawStippledSunburst(ctx, sunX, sunY, sunR, getFloorTheme(5), this.elapsedSeconds * 0.04);

    for (const cloud of this.clouds) {
      const cx = cloud.x * width + farShift;
      const cy = clamp(cloud.yRatio * groundY * 0.82 + 24, 48, groundY - 40);
      drawPastelCloud(ctx, cx, cy, cloud.width, cloud.height, towerTheme, cloud.alpha * 0.78);
    }

    ctx.save();
    ctx.translate(midShift, 0);
    for (const b of this.skyline) {
      const bx = b.normX * width;
      const bw = b.widthRatio * width * 0.85;
      const bh = b.heightRatio * (groundY * 0.44);
      const by = groundY - bh;
      ctx.fillStyle = b.layer === 0 ? hexToRgba('#B2C1DA', 0.42) : hexToRgba('#93A5C4', 0.48);
      ctx.strokeStyle = hexToRgba('#5B6C8C', 0.28);
      ctx.lineWidth = 1.1;
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeRect(bx, by, bw, bh);
      if (b.hasSpire) {
        ctx.beginPath();
        ctx.moveTo(bx + bw * 0.5, by);
        ctx.lineTo(bx + bw * 0.5, by - 12);
        ctx.stroke();
      }
    }
    ctx.restore();

    const earthGrad = ctx.createLinearGradient(0, groundY, 0, height);
    earthGrad.addColorStop(0, '#B9AFA4');
    earthGrad.addColorStop(0.22, '#A29890');
    earthGrad.addColorStop(1, '#7D7470');
    ctx.fillStyle = earthGrad;
    ctx.fillRect(0, groundY, width, height - groundY);

    ctx.fillStyle = '#9BB89E';
    ctx.fillRect(0, groundY - 5, width, 9);

    drawDitherRect(
      ctx,
      0,
      groundY + 10,
      width,
      Math.max(10, height - groundY - 10),
      'rgba(48, 40, 36, 0.16)',
      0.2,
    );

    ctx.strokeStyle = hexToRgba('#594F49', 0.24);
    ctx.lineWidth = 1.2;
    for (let s = 1; s <= 3; s += 1) {
      const sy = groundY + ((height - groundY) * s) / 4;
      ctx.beginPath();
      ctx.moveTo(0, sy);
      ctx.quadraticCurveTo(width * 0.25, sy - 4, width * 0.5, sy + 2);
      ctx.quadraticCurveTo(width * 0.75, sy + 5, width, sy - 2);
      ctx.stroke();
    }

    const retainW = this.geo.isCompact ? 10 : 18;
    const f1Band = this.towerGeo.bands[1];
    drawInkRoundedRect(
      ctx,
      building.x - retainW,
      groundY - 4,
      retainW + 4,
      f1Band.h + 14,
      3,
      {
        fillStyle: '#8A8482',
        strokeStyle: towerTheme.inkSoft,
        lineWidth: 1.5,
        seed: 951,
        boilFrame,
      },
    );
    drawInkRoundedRect(
      ctx,
      building.x + building.w - 4,
      groundY - 4,
      retainW + 4,
      f1Band.h + 14,
      3,
      {
        fillStyle: '#8A8482',
        strokeStyle: towerTheme.inkSoft,
        lineWidth: 1.5,
        seed: 952,
        boilFrame,
      },
    );

    drawInkPath(
      ctx,
      [
        { x: 0, y: groundY },
        { x: building.x - retainW, y: groundY },
      ],
      {
        strokeStyle: towerTheme.ink,
        lineWidth: 2.2,
        wobble: 0.65,
        seed: 953,
        boilFrame,
      },
    );
    drawInkPath(
      ctx,
      [
        { x: building.x + building.w + retainW, y: groundY },
        { x: width, y: groundY },
      ],
      {
        strokeStyle: towerTheme.ink,
        lineWidth: 2.2,
        wobble: 0.65,
        seed: 954,
        boilFrame,
      },
    );
  }

  private drawTowerRoofCrown(
    ctx: CanvasRenderingContext2D,
    towerTheme: ThemePalette,
    boilFrame: BoilFrame,
  ): void {
    const { building, roofHeight } = this.towerGeo;
    const goldTheme = getFloorTheme(5);
    const brass = goldTheme.arch.brass;
    const brassHi = goldTheme.arch.brassHighlight;
    const cx = building.x + building.w * 0.5;
    const baseY = building.y;
    const domeRx = Math.min(building.w * 0.34, 240);
    const domeRy = Math.max(18, roofHeight * 0.68);
    const spireTopY = baseY - roofHeight;

    const radiance = ctx.createRadialGradient(cx, spireTopY + 12, 4, cx, spireTopY + 12, domeRx * 0.85);
    radiance.addColorStop(0, hexToRgba('#FFF4BF', 0.62));
    radiance.addColorStop(0.45, hexToRgba(goldTheme.gold, 0.2));
    radiance.addColorStop(1, hexToRgba(goldTheme.gold, 0));
    ctx.fillStyle = radiance;
    ctx.beginPath();
    ctx.arc(cx, spireTopY + 12, domeRx * 0.85, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx - domeRx, baseY);
    ctx.ellipse(cx, baseY, domeRx, domeRy, 0, Math.PI, 0);
    ctx.closePath();

    const domeGrad = ctx.createLinearGradient(cx - domeRx, baseY - domeRy, cx + domeRx, baseY);
    domeGrad.addColorStop(0, '#FFF8DF');
    domeGrad.addColorStop(0.48, '#DDF0FA');
    domeGrad.addColorStop(1, '#F6DF9C');
    ctx.fillStyle = domeGrad;
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = towerTheme.ink;
    ctx.stroke();

    ctx.clip();
    ctx.strokeStyle = hexToRgba(brass, 0.82);
    ctx.lineWidth = 1.8;
    for (const frac of [0.28, 0.58, 0.84]) {
      ctx.beginPath();
      ctx.ellipse(cx, baseY, domeRx * frac, domeRy, 0, Math.PI, 0);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx, baseY - domeRy);
    ctx.lineTo(cx, baseY);
    ctx.moveTo(cx - domeRx, baseY - domeRy * 0.45);
    ctx.lineTo(cx + domeRx, baseY - domeRy * 0.45);
    ctx.stroke();
    ctx.restore();

    drawInkPath(
      ctx,
      [
        { x: cx, y: baseY - domeRy },
        { x: cx, y: spireTopY },
      ],
      {
        strokeStyle: towerTheme.ink,
        lineWidth: 2.6,
        wobble: 0.35,
        seed: 960,
        boilFrame,
      },
    );

    ctx.beginPath();
    ctx.arc(cx, spireTopY, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = brassHi;
    ctx.fill();
    ctx.strokeStyle = towerTheme.ink;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, baseY - domeRy - 2, 7, 0, Math.PI * 2);
    ctx.fillStyle = brass;
    ctx.fill();
    ctx.stroke();

    const parapetW = building.w + 18;
    drawInkRoundedRect(ctx, building.x - 9, baseY - 9, parapetW, 12, 4, {
      fillStyle: '#F2E5C9',
      strokeStyle: towerTheme.ink,
      lineWidth: 2,
      washColor: brass,
      washAlpha: 0.25,
      theme: goldTheme,
      seed: 962,
      boilFrame,
    });

    const finialOffsets = [building.x - 2, building.x + building.w + 2];
    for (let i = 0; i < finialOffsets.length; i += 1) {
      const fx = finialOffsets[i]!;
      ctx.beginPath();
      ctx.arc(fx, baseY - 12, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = brass;
      ctx.fill();
      ctx.strokeStyle = towerTheme.ink;
      ctx.lineWidth = 1.3;
      ctx.stroke();
    }
  }

  private drawTowerShellAndFloors(
    ctx: CanvasRenderingContext2D,
    towerTheme: ThemePalette,
    boilFrame: BoilFrame,
    collectHits: boolean,
  ): void {
    const { building } = this.towerGeo;

    ctx.save();
    ctx.fillStyle = 'rgba(28, 36, 54, 0.14)';
    ctx.beginPath();
    ctx.roundRect(building.x + 8, building.y + 8, building.w, building.h + 4, 8);
    ctx.fill();
    ctx.restore();

    drawInkRoundedRect(ctx, building.x, building.y, building.w, building.h, 8, {
      fillStyle: '#EFE7DA',
      strokeStyle: towerTheme.ink,
      lineWidth: 2.6,
      washColor: '#C5B8A5',
      washAlpha: 0.24,
      theme: towerTheme,
      seed: 970,
      boilFrame,
    });

    for (const fid of this.towerGeo.floorOrder) {
      this.drawTowerFloorBand(ctx, fid, boilFrame, collectHits);
    }

    drawInkRoundedRect(ctx, building.x - 6, building.y + building.h - 4, building.w + 12, 10, 4, {
      fillStyle: '#7A7578',
      strokeStyle: towerTheme.ink,
      lineWidth: 2,
      seed: 979,
      boilFrame,
    });
  }

  private drawTowerFloorBand(
    ctx: CanvasRenderingContext2D,
    fid: FloorId,
    boilFrame: BoilFrame,
    collectHits: boolean,
  ): void {
    const band = this.towerGeo.bands[fid];
    const { roomLeft, roomRight, roomWidth } = this.towerGeo;
    const floorTheme = getFloorTheme(fid);
    const spec = FLOORS[fid];
    const isHovered = this.hoveredTowerFloor === fid;
    const isEarnedFloor = this.localAvatar !== null && this.localAvatar.earnedFloor === fid;

    const spotlightCount = this.spotlight !== null ? (this.spotlight.countsByFloor[fid] ?? 0) : null;
    const isSpotlightHit = spotlightCount !== null && spotlightCount > 0;
    const isSpotlightDimmed = spotlightCount !== null && spotlightCount === 0;

    const innerTop = band.y + 3;
    const innerH = Math.max(24, band.h - 6);
    const deckH = Math.max(10, innerH * 0.22);
    const deckY = innerTop + innerH - deckH;

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(roomLeft, innerTop, roomWidth, innerH, 3);
    ctx.clip();

    this.drawMiniFloorInterior(ctx, fid, floorTheme, roomLeft, innerTop, roomWidth, innerH, deckY, deckH, boilFrame);
    this.drawMiniFloorCritters(
      ctx,
      fid,
      floorTheme,
      roomLeft,
      roomWidth,
      deckY,
      deckH,
      innerH,
      boilFrame,
      isSpotlightDimmed,
    );

    if (isSpotlightDimmed) {
      ctx.fillStyle = 'rgba(24, 31, 46, 0.36)';
      ctx.fillRect(roomLeft, innerTop, roomWidth, innerH);
    }

    if (isHovered) {
      ctx.fillStyle = hexToRgba(spec.accentHex, 0.14);
      ctx.fillRect(roomLeft, innerTop, roomWidth, innerH);
    }

    ctx.restore();

    if (isSpotlightHit) {
      ctx.save();
      ctx.strokeStyle = '#E5A823';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.roundRect(roomLeft + 1, innerTop + 1, roomWidth - 2, innerH - 2, 3);
      ctx.stroke();
      ctx.restore();
    }

    if (isHovered) {
      drawInkRoundedRect(ctx, band.x + 1, band.y + 1, band.w - 2, band.h - 2, 5, {
        strokeStyle: spec.accentHex,
        lineWidth: 2.6,
        wobble: 0.45,
        seed: 980 + fid * 7,
        boilFrame,
      });
    }

    if (fid > 1) {
      const slabY = band.y + band.h;
      ctx.fillStyle = '#D9CFC0';
      ctx.fillRect(this.towerGeo.building.x + 2, slabY - 2.5, this.towerGeo.building.w - 4, 5);
      drawInkPath(
        ctx,
        [
          { x: this.towerGeo.building.x, y: slabY },
          { x: this.towerGeo.building.x + this.towerGeo.building.w, y: slabY },
        ],
        {
          strokeStyle: floorTheme.ink,
          lineWidth: 2,
          wobble: 0.45,
          doublePass: false,
          seed: 990 + fid,
          boilFrame,
        },
      );
    }

    const stats = this.floorStats?.[fid] ?? null;
    const tagY = innerTop + (this.geo.isCompact ? 11 : 13);
    const tagX = roomLeft + 7;
    const fontSize = this.geo.isCompact ? 7.4 : 8.8;

    let tagText: string;
    let tagBg = hexToRgba(floorTheme.surface, 0.92);
    let tagBorder = spec.accentHex;
    let tagTextColor = floorTheme.ink;
    let tagDot = spec.accentHex;

    if (this.spotlight !== null && spotlightCount !== null) {
      const sym = cleanTokenSymbol(this.spotlight.symbol);
      const plural = spotlightCount === 1 ? 'TRADER' : 'TRADERS';
      tagText = `${spec.code} ${spec.name.toUpperCase()} · ${spotlightCount} $${sym} ${plural}`;
      if (isSpotlightHit) {
        tagBg = '#FEF3C7';
        tagBorder = '#D97706';
        tagTextColor = '#78350F';
        tagDot = '#D97706';
      } else {
        tagBg = 'rgba(232, 236, 244, 0.72)';
        tagBorder = '#8C97AD';
        tagTextColor = '#556078';
        tagDot = '#8C97AD';
      }
    } else if (stats !== null) {
      const traderWord = stats.totalTraders === 1 ? 'TRADER' : 'TRADERS';
      tagText = this.geo.isCompact
        ? `${spec.code} ${spec.name.toUpperCase()} · ${stats.totalTraders} · ${formatSignedUsd(stats.combinedRealizedPnlUsd)}`
        : `${spec.code} ${spec.name.toUpperCase()} · ${stats.totalTraders} ${traderWord} · ${formatSignedUsd(stats.combinedRealizedPnlUsd)}`;
    } else {
      tagText = `${spec.code} ${spec.name.toUpperCase()} · ${spec.rangeLabel.toUpperCase()}`;
    }

    drawStenciledTag(ctx, tagX, tagY, tagText, floorTheme, {
      align: 'left',
      fontSize,
      paddingX: this.geo.isCompact ? 5 : 7,
      paddingY: 2.2,
      chamfer: 2.5,
      bgColor: tagBg,
      textColor: tagTextColor,
      borderColor: tagBorder,
      dotColor: tagDot,
      alpha: isSpotlightDimmed ? 0.78 : 1,
    });

    if (isEarnedFloor) {
      drawStenciledTag(ctx, roomRight - 8, tagY, 'YOUR FLOOR', floorTheme, {
        align: 'right',
        fontSize: this.geo.isCompact ? 7.2 : 8.4,
        paddingX: 6,
        paddingY: 2.2,
        chamfer: 2.5,
        bgColor: '#F5C443',
        textColor: '#2A1D06',
        borderColor: '#8B5A00',
        dotColor: '#FFF7D6',
      });
    } else if (isHovered) {
      drawStenciledTag(ctx, roomRight - 8, tagY, 'ENTER →', floorTheme, {
        align: 'right',
        fontSize: this.geo.isCompact ? 7.2 : 8.4,
        paddingX: 6,
        paddingY: 2.2,
        chamfer: 2.5,
        bgColor: spec.accentHex,
        textColor: contrastInkFor(spec.accentHex, floorTheme),
        borderColor: floorTheme.ink,
      });
    }

    if (collectHits) {
      this.hitRegions.push({
        key: `floor:${fid}`,
        rect: band,
        target: { kind: 'floor', floorId: fid, stats },
      });
    }
  }

  private drawMiniFloorInterior(
    ctx: CanvasRenderingContext2D,
    fid: FloorId,
    theme: ThemePalette,
    rx: number,
    ry: number,
    rw: number,
    rh: number,
    deckY: number,
    deckH: number,
    boilFrame: BoilFrame,
  ): void {
    const arch = theme.arch;

    const wallGrad = ctx.createLinearGradient(0, ry, 0, deckY);
    if (fid === 5) {
      wallGrad.addColorStop(0, '#FBF3DC');
      wallGrad.addColorStop(1, '#F2DFB4');
    } else if (fid === 4) {
      wallGrad.addColorStop(0, arch.skyTop);
      wallGrad.addColorStop(0.6, '#F5B89E');
      wallGrad.addColorStop(1, arch.skyBottom);
    } else if (fid === 3) {
      wallGrad.addColorStop(0, arch.wallTop);
      wallGrad.addColorStop(1, arch.wallBottom);
    } else if (fid === 2) {
      wallGrad.addColorStop(0, arch.wallTop);
      wallGrad.addColorStop(1, arch.wallBottom);
    } else {
      wallGrad.addColorStop(0, arch.wallBottom);
      wallGrad.addColorStop(1, arch.wainscot);
    }
    ctx.fillStyle = wallGrad;
    ctx.fillRect(rx, ry, rw, deckY - ry);

    const floorGrad = ctx.createLinearGradient(0, deckY, 0, ry + rh);
    floorGrad.addColorStop(0, arch.floorLight);
    floorGrad.addColorStop(1, arch.floorDark);
    ctx.fillStyle = floorGrad;
    ctx.fillRect(rx, deckY, rw, deckH + 2);

    if (fid === 5) {
      const cx = rx + rw * 0.5;
      drawStippledSunburst(ctx, cx, ry + (deckY - ry) * 0.48, Math.min(rw * 0.14, rh * 0.52), theme, this.elapsedSeconds * 0.05);

      ctx.strokeStyle = hexToRgba(arch.trim, 0.45);
      ctx.lineWidth = 1.4;
      for (const s of [0.46, 0.3, 0.16]) {
        ctx.beginPath();
        ctx.ellipse(cx, deckY - 4, rw * s, (deckY - ry) * 0.85, 0, Math.PI, 0);
        ctx.stroke();
      }

      const carpetH = Math.max(5, deckH * 0.48);
      ctx.fillStyle = hexToRgba(arch.rugPrimary, 0.78);
      ctx.fillRect(rx + 12, deckY + (deckH - carpetH) * 0.5, rw - 24, carpetH);
      ctx.strokeStyle = arch.rugAccent;
      ctx.lineWidth = 1;
      ctx.strokeRect(rx + 15, deckY + (deckH - carpetH) * 0.5 + 1.5, rw - 30, Math.max(2, carpetH - 3));

      const spread = Math.min(rw * 0.13, 62);
      const pedSpecs = [
        { x: cx - spread, h: 15, c: '#98A8C4' },
        { x: cx, h: 21, c: arch.brass },
        { x: cx + spread, h: 13, c: '#CE8560' },
      ];
      for (const p of pedSpecs) {
        ctx.fillStyle = arch.wallTop;
        ctx.strokeStyle = theme.inkSoft;
        ctx.lineWidth = 1.1;
        ctx.fillRect(p.x - 10, deckY - p.h + 2, 20, p.h);
        ctx.strokeRect(p.x - 10, deckY - p.h + 2, 20, p.h);
        ctx.fillStyle = arch.brass;
        ctx.fillRect(p.x - 12, deckY - p.h, 24, 3);
        ctx.beginPath();
        ctx.arc(p.x, deckY - p.h - 7, 5, 0, Math.PI * 2);
        ctx.fillStyle = p.c;
        ctx.fill();
        ctx.stroke();
      }

      for (let m = 0; m < 10; m += 1) {
        const mote = this.motes[m]!;
        const mx = rx + mote.x * rw + Math.sin(this.elapsedSeconds + mote.phase) * 4;
        const my = ry + mote.y * (deckY - ry);
        const tw = 0.5 + 0.5 * Math.sin(this.elapsedSeconds * 3 + mote.phase);
        ctx.fillStyle = hexToRgba(theme.gold, 0.55 * tw);
        ctx.beginPath();
        ctx.arc(mx, my, 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (fid === 4) {
      const sunX = rx + rw * 0.74;
      const sunY = ry + (deckY - ry) * 0.46;
      const sunG = ctx.createRadialGradient(sunX, sunY, 3, sunX, sunY, rh * 0.55);
      sunG.addColorStop(0, 'rgba(255, 244, 200, 0.78)');
      sunG.addColorStop(1, 'rgba(255, 212, 160, 0)');
      ctx.fillStyle = sunG;
      ctx.beginPath();
      ctx.arc(sunX, sunY, rh * 0.55, 0, Math.PI * 2);
      ctx.fill();

      for (const b of this.skyline.slice(0, 10)) {
        const bx = rx + b.normX * rw;
        const bw = b.widthRatio * rw * 0.9;
        const bh = b.heightRatio * (deckY - ry) * 1.1;
        ctx.fillStyle = hexToRgba('#8A5C6C', 0.42);
        ctx.fillRect(bx, deckY - bh, bw, bh);
      }

      ctx.fillStyle = arch.wood;
      ctx.fillRect(rx, ry + 18, rw, 5);
      ctx.strokeStyle = theme.inkSoft;
      ctx.lineWidth = 1;
      ctx.strokeRect(rx, ry + 18, rw, 5);

      const swags = this.geo.isCompact ? 3 : 5;
      const span = rw / swags;
      for (let s = 0; s < swags; s += 1) {
        const sx0 = rx + s * span;
        const sx1 = sx0 + span;
        const midX = (sx0 + sx1) * 0.5;
        const sagY = ry + 34 + (s % 2) * 4;
        ctx.beginPath();
        ctx.moveTo(sx0, ry + 23);
        ctx.quadraticCurveTo(midX, sagY, sx1, ry + 23);
        ctx.strokeStyle = hexToRgba(theme.inkSoft, 0.65);
        ctx.lineWidth = 1;
        ctx.stroke();

        for (let b = 1; b <= 3; b += 1) {
          const u = b / 4;
          const inv = 1 - u;
          const lx = inv * inv * sx0 + 2 * inv * u * midX + u * u * sx1;
          const ly = inv * inv * (ry + 23) + 2 * inv * u * sagY + u * u * (ry + 23);
          const g = ctx.createRadialGradient(lx, ly + 2, 1, lx, ly + 2, 9);
          g.addColorStop(0, hexToRgba(arch.glowColor, 0.72));
          g.addColorStop(1, hexToRgba(arch.glowColor, 0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(lx, ly + 2, 9, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#FFE38A';
          ctx.beginPath();
          ctx.arc(lx, ly + 2, 2.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.strokeStyle = hexToRgba(arch.woodDark, 0.55);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(rx, deckY - 11);
      ctx.lineTo(rx + rw, deckY - 11);
      ctx.stroke();
    } else if (fid === 3) {
      const winCount = this.geo.isCompact ? 4 : 6;
      const bayW = rw / winCount;
      ctx.strokeStyle = hexToRgba(arch.trim, 0.35);
      ctx.lineWidth = 1.1;
      for (let i = 0; i < winCount; i += 1) {
        const wx = rx + i * bayW + 6;
        const ww = bayW - 12;
        ctx.fillStyle = hexToRgba(arch.skyTop, 0.55);
        ctx.fillRect(wx, ry + 10, ww, deckY - ry - 18);
        ctx.strokeRect(wx, ry + 10, ww, deckY - ry - 18);
      }

      const tickH = this.geo.isCompact ? 13 : 15;
      const tickY = ry + Math.max(22, (deckY - ry) * 0.34);
      ctx.fillStyle = '#1D2944';
      ctx.fillRect(rx + 6, tickY, rw - 12, tickH);
      ctx.strokeStyle = theme.ink;
      ctx.lineWidth = 1.1;
      ctx.strokeRect(rx + 6, tickY, rw - 12, tickH);

      const entries = this.buildTickerEntries();
      ctx.save();
      ctx.beginPath();
      ctx.rect(rx + 8, tickY + 1, rw - 16, tickH - 2);
      ctx.clip();
      ctx.font = `700 ${this.geo.isCompact ? 7 : 8}px ${MONO_FONT}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const segs = entries.map((e) => {
        const text = `${e.symbol} ${e.changeText}`;
        return { e, w: ctx.measureText(text).width + 16 };
      });
      const tapeW = Math.max(80, segs.reduce((acc, s) => acc + s.w, 0));
      const scroll = (this.elapsedSeconds * 30) % tapeW;
      const ty = tickY + tickH * 0.5 + 0.5;
      for (let copy = 0; copy < 3; copy += 1) {
        let cx = rx + 8 - scroll + copy * tapeW;
        if (cx > rx + rw) {
          break;
        }
        for (const seg of segs) {
          if (cx + seg.w >= rx && cx <= rx + rw) {
            ctx.fillStyle = '#F4F8FF';
            ctx.fillText(seg.e.symbol, cx, ty);
            const sw = ctx.measureText(seg.e.symbol).width;
            ctx.fillStyle = seg.e.isUp ? '#6DE2B6' : '#FF969F';
            ctx.fillText(seg.e.changeText, cx + sw + 4, ty);
          }
          cx += seg.w;
        }
      }
      ctx.restore();

      const desks = this.geo.isCompact ? 2 : 3;
      for (let i = 0; i < desks; i += 1) {
        const dx = rx + rw * ((i + 0.5) / desks);
        ctx.fillStyle = arch.wood;
        ctx.fillRect(dx - 18, deckY - 11, 36, 12);
        ctx.strokeStyle = theme.inkSoft;
        ctx.lineWidth = 1;
        ctx.strokeRect(dx - 18, deckY - 11, 36, 12);
        ctx.fillStyle = '#19243B';
        ctx.fillRect(dx - 11, deckY - 22, 22, 11);
        for (let b = 0; b < 4; b += 1) {
          const h = 3 + Math.abs(Math.sin(this.elapsedSeconds * 2 + i + b)) * 5;
          ctx.fillStyle = b % 2 === 0 ? '#68DFB5' : '#F28590';
          ctx.fillRect(dx - 9 + b * 5, deckY - 13 - h, 3, h);
        }
      }
    } else if (fid === 2) {
      const arches = this.geo.isCompact ? 4 : 6;
      const bayW = rw / arches;
      const archTop = ry + 14;
      const sillY = deckY - 12;
      for (let i = 0; i < arches; i += 1) {
        const cx = rx + (i + 0.5) * bayW;
        const hw = bayW * 0.38;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(cx - hw, sillY);
        ctx.lineTo(cx - hw, archTop + 14);
        ctx.ellipse(cx, archTop + 14, hw, 14, 0, Math.PI, 0);
        ctx.lineTo(cx + hw, sillY);
        ctx.closePath();
        ctx.fillStyle = hexToRgba(arch.skyTop, 0.6);
        ctx.fill();
        ctx.strokeStyle = hexToRgba(arch.trim, 0.55);
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.restore();
      }

      const tileW = 18;
      ctx.fillStyle = hexToRgba(arch.floorDark, 0.55);
      for (let x = rx; x < rx + rw; x += tileW * 2) {
        ctx.fillRect(x, deckY, tileW, deckH * 0.5);
        ctx.fillRect(x + tileW, deckY + deckH * 0.5, tileW, deckH * 0.5);
      }

      const deskX = rx + rw * 0.36;
      ctx.fillStyle = arch.wood;
      ctx.strokeStyle = theme.inkSoft;
      ctx.lineWidth = 1.1;
      ctx.fillRect(deskX - 24, deckY - 14, 48, 15);
      ctx.strokeRect(deskX - 24, deckY - 14, 48, 15);
      ctx.beginPath();
      ctx.arc(deskX + 12, deckY - 15, 3.5, Math.PI, 0);
      ctx.fillStyle = arch.brass;
      ctx.fill();

      for (const px of [rx + 18, rx + rw - 18]) {
        ctx.fillStyle = '#D58468';
        ctx.fillRect(px - 7, deckY - 9, 14, 10);
        ctx.strokeStyle = '#3E9A7A';
        ctx.lineWidth = 1.6;
        for (const ang of [-0.7, -0.25, 0.25, 0.7]) {
          const sway = Math.sin(this.elapsedSeconds * 1.6 + px + ang) * 0.08;
          ctx.beginPath();
          ctx.moveTo(px, deckY - 9);
          ctx.lineTo(px + Math.sin(ang + sway) * 12, deckY - 9 - Math.cos(ang + sway) * 12);
          ctx.stroke();
        }
      }
    } else {
      const arches = this.geo.isCompact ? 3 : 4;
      const bayW = rw / arches;
      ctx.strokeStyle = hexToRgba(arch.trim, 0.35);
      ctx.lineWidth = 1.2;
      for (let i = 0; i < arches; i += 1) {
        const cx = rx + (i + 0.5) * bayW;
        const hw = bayW * 0.42;
        ctx.beginPath();
        ctx.moveTo(cx - hw, deckY);
        ctx.lineTo(cx - hw, ry + 26);
        ctx.ellipse(cx, ry + 26, hw, 18, 0, Math.PI, 0);
        ctx.lineTo(cx + hw, deckY);
        ctx.stroke();

        const gw = Math.min(44, bayW * 0.48);
        const gx = cx - gw * 0.5;
        const gy = ry + 18;
        ctx.fillStyle = arch.skyTop;
        ctx.fillRect(gx, gy, gw, 12);
        ctx.strokeStyle = theme.inkSoft;
        ctx.lineWidth = 1;
        ctx.strokeRect(gx, gy, gw, 12);
        ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        for (let r = 0; r < 4; r += 1) {
          const drop = this.rain[(i * 7 + r) % this.rain.length]!;
          const rxp = gx + drop.x * gw;
          const ryp = gy + drop.y * 12;
          ctx.beginPath();
          ctx.moveTo(rxp, ryp);
          ctx.lineTo(rxp - 2, ryp + 4);
          ctx.stroke();
        }
      }

      const bulbs = this.geo.isCompact ? 3 : 4;
      for (let i = 0; i < bulbs; i += 1) {
        const bx = rx + rw * ((i + 0.5) / bulbs);
        const by = ry + 24 + (i % 2) * 5;
        const flick = 0.88 + Math.sin(this.elapsedSeconds * 3.5 + i * 2) * 0.1;
        const g = ctx.createRadialGradient(bx, by, 1, bx, by, 24 * flick);
        g.addColorStop(0, hexToRgba(arch.glowColor, 0.55));
        g.addColorStop(1, hexToRgba(arch.glowColor, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(bx, by, 24 * flick, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = theme.inkSoft;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(bx, ry);
        ctx.lineTo(bx, by - 3);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(bx, by, 3, 0, Math.PI * 2);
        ctx.fillStyle = arch.glowColor;
        ctx.fill();
      }

      const boilerX = rx + 14;
      ctx.fillStyle = arch.wood;
      ctx.strokeStyle = theme.inkSoft;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.roundRect(boilerX, deckY - 24, 18, 25, 4);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(boilerX + 9, deckY - 15, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFDF4';
      ctx.fill();
      ctx.stroke();

      const rugW = Math.min(rw * 0.5, 220);
      const rugX = rx + (rw - rugW) * 0.5;
      ctx.fillStyle = hexToRgba(arch.rugPrimary, 0.78);
      ctx.fillRect(rugX, deckY + 2, rugW, Math.max(5, deckH - 5));
      ctx.strokeStyle = arch.rugAccent;
      ctx.lineWidth = 1;
      ctx.strokeRect(rugX + 3, deckY + 4, rugW - 6, Math.max(2, deckH - 9));
    }

    drawInkPath(
      ctx,
      [
        { x: rx, y: deckY },
        { x: rx + rw, y: deckY },
      ],
      {
        strokeStyle: hexToRgba(theme.ink, 0.75),
        lineWidth: 1.4,
        wobble: 0.35,
        doublePass: false,
        seed: 910 + fid * 5,
        boilFrame,
      },
    );
  }

  private drawMiniFloorCritters(
    ctx: CanvasRenderingContext2D,
    fid: FloorId,
    theme: ThemePalette,
    rx: number,
    rw: number,
    deckY: number,
    deckH: number,
    innerH: number,
    boilFrame: BoilFrame,
    floorDimmedBySpotlight: boolean,
  ): void {
    const miniList = this.towerMiniNpcsByFloor.get(fid) ?? [];
    const showSelfHere =
      this.localAvatar !== null &&
      this.localMiniMotion !== null &&
      this.localAvatar.earnedFloor === fid;
    const spotlightWallets = this.getSpotlightWalletSet(fid);

    const walkMinX = rx + 20;
    const walkMaxX = Math.max(walkMinX + 40, rx + rw - 20);
    const baseScale = clamp(innerH / 195, 0.36, 0.5);

    const drawList: MiniCritterRuntime[] = [...miniList];
    if (showSelfHere && this.localMiniMotion !== null) {
      drawList.push(this.localMiniMotion);
    }

    drawList.sort((a, b) => a.lane - b.lane);

    for (const rt of drawList) {
      const cx = walkMinX + clamp(rt.normX, 0, 1) * (walkMaxX - walkMinX);
      const laneFrac = rt.lane === 0 ? 0.25 : rt.lane === 1 ? 0.5 : 0.72;
      const cy = deckY + deckH * laneFrac;
      const scale = rt.isSelf ? baseScale * 1.08 : baseScale;

      const isSpotlightMatch =
        this.spotlight !== null &&
        !rt.isSelf &&
        (spotlightWallets.has(rt.wallet) || rt.tokenAddress === this.spotlight.tokenAddress);

      const alpha =
        rt.isSelf
          ? 1
          : this.spotlight !== null
            ? isSpotlightMatch
              ? 1
              : floorDimmedBySpotlight
                ? 0.38
                : 0.42
            : 1;

      if (rt.isSelf) {
        const pulse = 1 + Math.sin(this.elapsedSeconds * 3.8) * 0.1;
        const glow = ctx.createRadialGradient(cx, cy - 12 * scale, 2, cx, cy - 12 * scale, 26 * scale * pulse);
        glow.addColorStop(0, 'rgba(255, 224, 102, 0.72)');
        glow.addColorStop(1, 'rgba(255, 224, 102, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(cx, cy - 12 * scale, 26 * scale * pulse, 0, Math.PI * 2);
        ctx.fill();

        ctx.beginPath();
        ctx.ellipse(cx, cy + 1, 16 * scale * pulse, 5 * scale * pulse, 0, 0, Math.PI * 2);
        ctx.strokeStyle = '#F5B82E';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      } else if (isSpotlightMatch) {
        const pulse = 1 + Math.sin(this.elapsedSeconds * 3.2 + rt.seed) * 0.08;
        ctx.beginPath();
        ctx.ellipse(cx, cy + 1, 15 * scale * pulse, 4.5 * scale * pulse, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(245, 196, 67, 0.35)';
        ctx.fill();
        ctx.strokeStyle = '#D97706';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }

      drawCritter(
        ctx,
        {
          x: cx,
          y: cy,
          role: rt.role,
          species: rt.species,
          facing: rt.facing,
          scale,
          accentColor: rt.accentColor,
          mood: rt.moodOverride ?? rt.mood,
          walkPhase: rt.walkPhase,
          flapPhase: rt.flapPhase,
          hopHeight: rt.hopHeight * 0.45,
          blink: rt.blinkDuration > 0 ? 1 : 0,
          bellyLagX: rt.bellyLagX * 0.5,
          bellyLagY: rt.bellyLagY * 0.5,
          hasLantern: fid === 5 || rt.isSelf,
          lod: 'compact',
          boilFrame,
          seed: rt.seed,
          highlighted: rt.isSelf,
          alpha,
        },
        theme,
      );
    }
  }

  private drawTowerElevatorShaft(
    ctx: CanvasRenderingContext2D,
    towerTheme: ThemePalette,
    boilFrame: BoilFrame,
  ): void {
    const { shaft, bands } = this.towerGeo;
    const goldTheme = getFloorTheme(5);
    const brass = goldTheme.arch.brass;
    const brassHi = goldTheme.arch.brassHighlight;

    drawInkRoundedRect(ctx, shaft.x, shaft.y, shaft.w, shaft.h, 5, {
      fillStyle: '#2B2729',
      strokeStyle: towerTheme.ink,
      lineWidth: 2,
      seed: 940,
      boilFrame,
    });

    drawDitherRect(ctx, shaft.x + 3, shaft.y + 3, shaft.w - 6, shaft.h - 6, 'rgba(0,0,0,0.22)', 0.24);

    const cabMoving = Math.abs(this.towerCabTargetFloor - this.towerCabFloor) > 0.04;
    const cableOffset = cabMoving ? this.elapsedSeconds * 46 : 0;
    ctx.save();
    ctx.strokeStyle = hexToRgba(brassHi, 0.62);
    ctx.lineWidth = 1.3;
    ctx.setLineDash([4, 4]);
    ctx.lineDashOffset = cableOffset;
    const c1 = shaft.x + shaft.w * 0.36;
    const c2 = shaft.x + shaft.w * 0.64;
    ctx.beginPath();
    ctx.moveTo(c1, shaft.y + 4);
    ctx.lineTo(c1, shaft.y + shaft.h - 4);
    ctx.moveTo(c2, shaft.y + 4);
    ctx.lineTo(c2, shaft.y + shaft.h - 4);
    ctx.stroke();
    ctx.restore();

    for (const fid of this.towerGeo.floorOrder) {
      const band = bands[fid];
      const cy = band.y + band.h * 0.5;
      const active =
        this.hoveredTowerFloor === fid ||
        (this.hoveredTowerFloor === null && Math.round(this.towerCabTargetFloor) === fid);

      ctx.beginPath();
      ctx.arc(shaft.x + shaft.w * 0.5, cy, this.geo.isCompact ? 7 : 9, 0, Math.PI * 2);
      ctx.fillStyle = active ? '#FFF4C4' : '#3C373B';
      ctx.fill();
      ctx.strokeStyle = active ? brass : '#6B625C';
      ctx.lineWidth = active ? 1.8 : 1.1;
      ctx.stroke();

      ctx.font = `700 ${this.geo.isCompact ? 7.5 : 9}px ${MONO_FONT}`;
      ctx.fillStyle = active ? '#B5402E' : '#C9BCA8';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(fid), shaft.x + shaft.w * 0.5, cy + 0.5);
    }

    const topCenterY = bands[5].y + bands[5].h * 0.5;
    const botCenterY = bands[1].y + bands[1].h * 0.5;
    const floorNorm = clamp((5 - this.towerCabFloor) / 4, 0, 1);
    const cabCy = lerp(topCenterY, botCenterY, floorNorm);
    const cabW = shaft.w - 8;
    const cabH = Math.min(bands[5].h * 0.72, 62);
    const cabX = shaft.x + 4;
    const cabY = cabCy - cabH * 0.5;

    const glowR = Math.max(cabW, cabH) * 0.85;
    const cabGlow = ctx.createRadialGradient(
      cabX + cabW * 0.5,
      cabCy,
      3,
      cabX + cabW * 0.5,
      cabCy,
      glowR,
    );
    cabGlow.addColorStop(0, hexToRgba('#FFF3B8', cabMoving ? 0.75 : 0.55));
    cabGlow.addColorStop(1, hexToRgba(brass, 0));
    ctx.fillStyle = cabGlow;
    ctx.beginPath();
    ctx.arc(cabX + cabW * 0.5, cabCy, glowR, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FFF3C4';
    ctx.fillRect(cabX + 2, cabY + 3, cabW - 4, cabH - 6);

    ctx.strokeStyle = hexToRgba(brass, 0.85);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(cabX + cabW * 0.5, cabY + 3);
    ctx.lineTo(cabX + cabW * 0.5, cabY + cabH - 3);
    ctx.moveTo(cabX + 3, cabY + cabH * 0.52);
    ctx.lineTo(cabX + cabW - 3, cabY + cabH * 0.52);
    ctx.stroke();

    drawInkRoundedRect(ctx, cabX, cabY, cabW, cabH, 4, {
      strokeStyle: brassHi,
      lineWidth: 2.2,
      wobble: 0.3,
      doublePass: false,
      seed: 944,
      boilFrame,
    });
    drawInkRoundedRect(ctx, cabX, cabY, cabW, cabH, 4, {
      strokeStyle: towerTheme.ink,
      lineWidth: 1.4,
      wobble: 0.35,
      doublePass: false,
      seed: 945,
      boilFrame,
    });

    ctx.beginPath();
    ctx.arc(cabX + cabW * 0.5, cabY - 3, 3, 0, Math.PI * 2);
    ctx.fillStyle = brass;
    ctx.fill();
    ctx.strokeStyle = towerTheme.ink;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  private drawPaperBase(ctx: CanvasRenderingContext2D, theme: ThemePalette = this.theme): void {
    const pattern = createPaperPattern(ctx, theme);
    if (pattern !== null) {
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, this.width, this.height);
    } else {
      ctx.fillStyle = theme.bg;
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
      const clean = cleanTokenSymbol(pool.symbol);
      const pct = Number.isFinite(pool.priceChange24hPct) ? pool.priceChange24hPct : 0;
      const sign = pct >= 0 ? '+' : '';
      return {
        tokenAddress: pool.tokenAddress,
        cleanSymbol: clean,
        symbol: `$${clean}`,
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
        const segRight = cursorX + item.totalW - 18;
        if (segRight >= clipX && cursorX <= clipX + clipW) {
          const hitKey = `token:ticker:${item.entry.tokenAddress}`;
          const isHovered = this.hoveredKey === hitKey;
          const isSpotlighted =
            this.spotlight !== null &&
            this.spotlight.tokenAddress === item.entry.tokenAddress;

          if (isHovered || isSpotlighted) {
            ctx.save();
            ctx.fillStyle = isSpotlighted
              ? 'rgba(245, 196, 67, 0.24)'
              : 'rgba(109, 162, 255, 0.24)';
            ctx.strokeStyle = isSpotlighted ? '#F5C443' : '#8DB4FF';
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            ctx.roundRect(cursorX - 5, ribbonY + 4, item.totalW - 14, ribbonH - 8, 4);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          }

          ctx.fillStyle = isSpotlighted ? '#FFE38A' : '#F7FBFF';
          ctx.fillText(item.entry.symbol, cursorX, midY);

          ctx.fillStyle = item.entry.isUp ? '#6DE2B6' : '#FF969F';
          ctx.fillText(item.entry.changeText, cursorX + item.symW + 8, midY);

          ctx.fillStyle = '#9EB5DC';
          ctx.fillText(item.entry.volText, cursorX + item.symW + 8 + item.chgW + 10, midY);

          ctx.fillStyle = '#E8C567';
          ctx.fillText('◆', cursorX + item.totalW - 16, midY);

          const visLeft = Math.max(clipX, cursorX - 4);
          const visRight = Math.min(clipX + clipW, segRight + 4);
          if (visRight - visLeft > 6) {
            this.hitRegions.push({
              key: hitKey,
              rect: {
                x: visLeft,
                y: ribbonY + 2,
                w: visRight - visLeft,
                h: ribbonH - 4,
              },
              target: {
                kind: 'token',
                tokenAddress: item.entry.tokenAddress,
                symbol: item.entry.cleanSymbol,
              },
            });
          }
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

    const topPools: {
      readonly tokenAddress: string;
      readonly symbol: string;
      readonly badgeLabel: string;
      readonly changeLabel: string;
    }[] = [];
    for (const pool of this.trendingPools.slice(0, 3)) {
      const clean = cleanTokenSymbol(pool.symbol);
      const pct = Number.isFinite(pool.priceChange24hPct) ? pool.priceChange24hPct : 0;
      const sign = pct >= 0 ? '+' : '';
      topPools.push({
        tokenAddress: pool.tokenAddress,
        symbol: clean,
        badgeLabel: clean.slice(0, 6),
        changeLabel: `${sign}${pct.toFixed(0)}%`,
      });
    }
    if (topPools.length < 3) {
      const npcs = this.npcsByFloor.get(5) ?? [];
      for (const npc of npcs) {
        if (topPools.length >= 3) {
          break;
        }
        const clean = cleanTokenSymbol(npc.tokenSymbol);
        if (
          npc.tokenAddress.length > 0 &&
          !topPools.some((t) => t.tokenAddress === npc.tokenAddress || t.symbol === clean)
        ) {
          topPools.push({
            tokenAddress: npc.tokenAddress,
            symbol: clean,
            badgeLabel: clean.slice(0, 6),
            changeLabel: formatSignedUsd(npc.realizedPnlUsd),
          });
        }
      }
    }
    for (const fallback of FALLBACK_TICKER) {
      if (topPools.length >= 3) {
        break;
      }
      if (!topPools.some((t) => t.symbol === fallback.cleanSymbol)) {
        topPools.push({
          tokenAddress: fallback.tokenAddress,
          symbol: fallback.cleanSymbol,
          badgeLabel: fallback.cleanSymbol.slice(0, 6),
          changeLabel: fallback.changeText,
        });
      }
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
      const hitKey = `token:pedestal:${token.tokenAddress}`;
      const isHovered = this.hoveredKey === hitKey;
      const isSpotlighted =
        this.spotlight !== null && this.spotlight.tokenAddress === token.tokenAddress;

      drawInkRoundedRect(ctx, pedX, pedY, pedW, ped.h, 5, {
        fillStyle: arch.wallTop,
        strokeStyle: isHovered || isSpotlighted ? '#B57409' : this.theme.ink,
        lineWidth: isHovered || isSpotlighted ? 2.4 : 1.75,
        washColor: isSpotlighted ? '#F5C443' : arch.wainscot,
        washAlpha: isSpotlighted ? 0.55 : 0.45,
        theme: this.theme,
        seed: 560 + ped.rank * 11,
        boilFrame,
      });

      drawInkRoundedRect(ctx, pedX - 5, pedY - 5, pedW + 10, 8, 3, {
        fillStyle: isHovered || isSpotlighted ? '#F7D266' : arch.brass,
        strokeStyle: this.theme.ink,
        lineWidth: 1.5,
        seed: 570 + ped.rank * 11,
        boilFrame,
      });

      const sealY =
        pedY -
        26 -
        Math.sin(this.elapsedSeconds * 2.1 + ped.rank) * 3 -
        pulse * 7 -
        (isHovered ? 3 : 0);
      const auraR = (isCompact ? 24 : 30) + pulse * 14 + (isHovered || isSpotlighted ? 8 : 0);
      const aura = ctx.createRadialGradient(ped.x, sealY, 4, ped.x, sealY, auraR);
      aura.addColorStop(0, hexToRgba(arch.glowColor, isHovered || isSpotlighted ? 0.85 : 0.65));
      aura.addColorStop(1, hexToRgba(arch.glowColor, 0));
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(ped.x, sealY, auraR, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.strokeStyle = hexToRgba(
        isSpotlighted ? '#D97706' : arch.brass,
        isHovered || isSpotlighted ? 0.92 : 0.52,
      );
      ctx.lineWidth = isHovered || isSpotlighted ? 2 : 1.25;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(ped.x, sealY, (isCompact ? 21 : 25) + (isHovered ? 2 : 0), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      drawWaxSeal(
        ctx,
        ped.x,
        sealY,
        isCompact ? 16 : 20,
        token.badgeLabel,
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
          bgColor: isSpotlighted ? '#FEF3C7' : arch.brassHighlight,
          textColor: this.theme.ink,
          borderColor: isSpotlighted ? '#D97706' : arch.trim,
        },
      );

      this.hitRegions.push({
        key: hitKey,
        rect: { x: pedX - 8, y: sealY - 24, w: pedW + 16, h: ped.h + 52 },
        target: {
          kind: 'token',
          tokenAddress: token.tokenAddress,
          symbol: token.symbol,
        },
        pedestalSlot: ped.poolIdx,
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
    const spotlightCount =
      this.spotlight !== null ? (this.spotlight.countsByFloor[this.floorId] ?? 0) : null;

    drawInkRoundedRect(ctx, x, y, w, h, 10, {
      fillStyle: hexToRgba(this.theme.surface, 0.94),
      strokeStyle: spotlightCount !== null && spotlightCount > 0 ? '#D97706' : this.theme.ink,
      lineWidth: 1.8,
      washColor: spotlightCount !== null && spotlightCount > 0 ? '#F5C443' : this.theme.cobalt,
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
    ctx.fillStyle = spotlightCount !== null && spotlightCount > 0 ? '#92400E' : this.theme.inkSoft;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const maxTaglineW = w - 24;
    let tagline =
      this.spotlight !== null && spotlightCount !== null
        ? `Spotlight $${cleanTokenSymbol(this.spotlight.symbol)} · ${spotlightCount} ${spotlightCount === 1 ? 'trader' : 'traders'} on this floor`
        : spec.tagline;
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
          readonly isSpotlightMatch: boolean;
        }
      | {
          readonly kind: 'self';
          readonly key: string;
          readonly avatar: LocalAvatar;
          readonly motion: AvatarMotion;
          readonly x: number;
          readonly y: number;
          readonly scale: number;
        };

    const items: DrawItem[] = [];
    const spotlightWallets = this.getSpotlightWalletSet(this.floorId);

    for (const rt of this.npcRuntimes.values()) {
      const x = this.normToStageX(rt.normX);
      const y = this.laneToStageY(rt.lane, rt.laneJitter);
      const baseScale = scaleForPnl(rt.npc.realizedPnlUsd, this.floorId);
      const scale = Number((baseScale * LANE_SCALES[rt.lane]).toFixed(3));
      const isSpotlightMatch =
        this.spotlight !== null &&
        (spotlightWallets.has(rt.npc.wallet) ||
          rt.npc.tokenAddress === this.spotlight.tokenAddress);

      let bubbleAlpha = 0;
      if (rt.speechTimer > 0 && (this.spotlight === null || isSpotlightMatch)) {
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
        isSpotlightMatch,
      });
    }

    if (this.localAvatar !== null && this.localMotion !== null) {
      const x = this.normToStageX(this.localMotion.normX);
      const y = this.laneToStageY(this.localMotion.lane, this.localMotion.laneJitter);
      const baseScale = scaleForPnl(
        this.localAvatar.realizedPnlUsd,
        this.localAvatar.earnedFloor,
      );
      const scale = Number((baseScale * LANE_SCALES[this.localMotion.lane]).toFixed(3));
      items.push({
        kind: 'self',
        key: `self:${this.localAvatar.wallet}`,
        avatar: this.localAvatar,
        motion: this.localMotion,
        x,
        y,
        scale,
      });
    }

    items.sort((a, b) => a.y - b.y);

    for (const item of items) {
      const isHovered = this.hoveredKey === item.key;
      const motion = item.kind === 'npc' ? item.rt : item.motion;
      const blink = motion.blinkDuration > 0 ? 1 : 0;
      const hasPenthouseLantern = this.floorId === 5;
      const lanternGlow = 0.8 + Math.sin(this.elapsedSeconds * 3.4 + item.x * 0.05) * 0.18;
      const dimNpc =
        item.kind === 'npc' && this.spotlight !== null && !item.isSpotlightMatch;
      const itemAlpha = dimNpc ? 0.35 : 1;

      const shadowFactor = Math.max(0.45, 1 - motion.hopHeight * 0.014);
      ctx.save();
      ctx.globalAlpha = itemAlpha;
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

        if (item.isSpotlightMatch) {
          ctx.save();
          const pulse = 1 + Math.sin(this.elapsedSeconds * 3.6 + npc.seed) * 0.08;
          const auraGlow = ctx.createRadialGradient(
            item.x,
            item.y - 24 * item.scale,
            6,
            item.x,
            item.y - 24 * item.scale,
            44 * item.scale * pulse,
          );
          auraGlow.addColorStop(0, 'rgba(255, 224, 118, 0.55)');
          auraGlow.addColorStop(0.55, 'rgba(245, 184, 46, 0.22)');
          auraGlow.addColorStop(1, 'rgba(245, 184, 46, 0)');
          ctx.fillStyle = auraGlow;
          ctx.beginPath();
          ctx.arc(item.x, item.y - 24 * item.scale, 44 * item.scale * pulse, 0, Math.PI * 2);
          ctx.fill();

          ctx.beginPath();
          ctx.ellipse(
            item.x,
            item.y + 2,
            28 * item.scale * pulse,
            8.6 * item.scale * pulse,
            0,
            0,
            Math.PI * 2,
          );
          ctx.fillStyle = 'rgba(245, 196, 67, 0.28)';
          ctx.fill();
          ctx.lineWidth = 2.2;
          ctx.strokeStyle = '#D97706';
          ctx.stroke();
          ctx.restore();
        }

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
            hasLantern: hasPenthouseLantern || item.isSpotlightMatch,
            lanternGlow,
            boilFrame,
            seed: npc.seed,
            label: npc.displayName,
            highlighted: isHovered || item.isSpotlightMatch,
            alpha: itemAlpha,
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
          bgColor: item.isSpotlightMatch
            ? '#FEF3C7'
            : pnlPositive
              ? '#E6F7F0'
              : '#FDEBEB',
          textColor: item.isSpotlightMatch
            ? '#78350F'
            : pnlPositive
              ? '#16654A'
              : '#9B2C35',
          borderColor: item.isSpotlightMatch
            ? '#D97706'
            : pnlPositive
              ? this.theme.verdigris
              : this.theme.vermilion,
          alpha: itemAlpha,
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
            alpha: itemAlpha,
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
        const { avatar } = item;
        const mood = item.motion.moodOverride ?? avatar.mood;

        ctx.save();
        const pulse = 1 + Math.sin(this.elapsedSeconds * 3.2) * 0.08;
        const warmHalo = ctx.createRadialGradient(
          item.x,
          item.y - 22 * item.scale,
          6,
          item.x,
          item.y - 22 * item.scale,
          46 * item.scale * pulse,
        );
        warmHalo.addColorStop(0, 'rgba(255, 226, 128, 0.42)');
        warmHalo.addColorStop(1, 'rgba(255, 226, 128, 0)');
        ctx.fillStyle = warmHalo;
        ctx.beginPath();
        ctx.arc(item.x, item.y - 22 * item.scale, 46 * item.scale * pulse, 0, Math.PI * 2);
        ctx.fill();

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
        ctx.fillStyle = hexToRgba(this.theme.gold, 0.34);
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#D99116';
        ctx.stroke();

        if (this.localDropHighlightTimer > 0) {
          const p = 1 - this.localDropHighlightTimer / 1.35;
          ctx.beginPath();
          ctx.ellipse(
            item.x,
            item.y + 2,
            (28 + p * 38) * item.scale,
            (9 + p * 12) * item.scale,
            0,
            0,
            Math.PI * 2,
          );
          ctx.strokeStyle = hexToRgba(this.theme.gold, (1 - p) * 0.9);
          ctx.lineWidth = 2.6 * (1 - p * 0.5);
          ctx.stroke();
        }
        ctx.restore();

        drawCritter(
          ctx,
          {
            x: item.x,
            y: item.y,
            role: 'keeper',
            species: avatar.species,
            facing: item.motion.facing,
            scale: item.scale,
            accentColor: avatar.accentColor,
            mood,
            walkPhase: item.motion.walkPhase,
            flapPhase: item.motion.flapPhase,
            hopHeight: item.motion.hopHeight,
            blink,
            bellyLagX: item.motion.bellyLagX,
            bellyLagY: item.motion.bellyLagY,
            hasLantern: true,
            lanternGlow,
            boilFrame,
            seed: avatar.seed,
            label: avatar.handle,
            highlighted: isHovered,
          },
          this.theme,
        );

        const pnlY = item.y + 27 * item.scale;
        drawStenciledTag(
          ctx,
          item.x,
          pnlY,
          `YOU · ${formatSignedUsd(avatar.realizedPnlUsd)}`,
          this.theme,
          {
            align: 'center',
            fontSize: Math.max(7.8, 8.4 * item.scale),
            paddingX: 5.5,
            paddingY: 1.8,
            chamfer: 2.2,
            bgColor: '#F5C443',
            textColor: '#2A1D06',
            borderColor: '#8B5A00',
          },
        );

        this.hitRegions.push({
          key: item.key,
          rect: {
            x: item.x - 28 * item.scale,
            y: item.y - 74 * item.scale - item.motion.hopHeight * item.scale,
            w: 56 * item.scale,
            h: 94 * item.scale,
          },
          target: { kind: 'self', avatar },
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
