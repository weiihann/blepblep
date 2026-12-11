import {
  FLOOR_IDS,
  FLOORS,
  formatPriceUsd,
  formatRoiPct,
  formatSignedUsd,
  formatUsd,
  MAX_HANDLE_LENGTH,
  parseFloorId,
  parseSolanaAddress,
  sanitizeText,
  shortAddress,
  type CameraViewMode,
  type FloorId,
  type LocalAvatar,
  type NpcTrader,
  type SolanaAddress,
  type TokenSpotlightResponse,
  type WalletDetail,
  type WalletProfile,
} from '../shared/domain.ts';
import { SoundEngine } from './audio/sound.ts';
import {
  fetchFloors,
  fetchTokenSpotlight,
  fetchWalletDetail,
  fetchWalletProfile,
} from './net.ts';
import { WalletDrawerController } from './ui/drawer.ts';
import { HudController } from './ui/hud.ts';
import { LoupeController, type LoupeBadgeTone, type LoupePayload } from './ui/loupe.ts';
import { ShareCardModal } from './ui/shareCard.ts';
import { TowerStage, type StageInspectTarget } from './visual/towerStage.ts';

function requireEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required element #${id}`);
  }
  return el as T;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function pnlBadgeTone(value: number): LoupeBadgeTone {
  if (value >= 100_000) {
    return 'accent';
  }
  if (value > 0) {
    return 'positive';
  }
  if (value < 0) {
    return 'danger';
  }
  return 'neutral';
}

function buildLoupePayload(target: StageInspectTarget): LoupePayload {
  switch (target.kind) {
    case 'npc': {
      const { npc } = target;
      const floor = FLOORS[npc.floorId];
      const roiText = formatRoiPct(npc.roiPct);
      return {
        key: `npc:${npc.wallet}:${npc.floorId}`,
        eyebrow: `${floor.code} ${floor.name.toUpperCase()} · ${npc.isSample ? 'DEMO PLACEHOLDER' : npc.archetype.toUpperCase()}`,
        title: npc.displayName,
        badge: npc.isSample
          ? `DEMO · ${formatSignedUsd(npc.realizedPnlUsd)}`
          : formatSignedUsd(npc.realizedPnlUsd),
        badgeTone: npc.isSample ? 'warning' : pnlBadgeTone(npc.realizedPnlUsd),
        lines: [
          { label: 'Token', value: `${npc.tokenSymbol} · ROI ${roiText}` },
          {
            label: 'Volume',
            value: `Buy ${formatUsd(npc.totalBuyUsd)} · Sell ${formatUsd(npc.totalSellUsd)}`,
          },
          {
            label: 'Avg Entry/Exit',
            value: `${formatPriceUsd(npc.avgBuyPriceUsd)} / ${formatPriceUsd(npc.avgSellPriceUsd)}`,
          },
          { label: 'Trades', value: `${npc.buys}B / ${npc.sells}S · ${npc.archetype}` },
        ],
        hint: npc.isSample
          ? 'Demo placeholder · Paste any Solana wallet for live CoinGecko data'
          : 'Click for full PnL, holdings, swaps & Compare vs Me',
      };
    }
    case 'self': {
      const { avatar } = target;
      const earned = FLOORS[avatar.earnedFloor];
      return {
        key: `self:${avatar.wallet}`,
        eyebrow: `YOU · EARNED ${earned.code} ${earned.name.toUpperCase()}`,
        title: avatar.handle,
        badge: formatSignedUsd(avatar.realizedPnlUsd),
        badgeTone: pnlBadgeTone(avatar.realizedPnlUsd),
        lines: [
          { label: 'Wallet', value: shortAddress(avatar.wallet) },
          { label: 'Realized', value: formatSignedUsd(avatar.realizedPnlUsd) },
          { label: 'Top token', value: avatar.topTokenSymbol ?? 'None yet' },
        ],
        hint: 'Click to inspect your full CoinGecko wallet profile',
      };
    }
    case 'floor': {
      const floor = FLOORS[target.floorId];
      const stats = target.stats;
      return {
        key: `floor:${target.floorId}:${stats?.totalTraders ?? 0}`,
        eyebrow: `${floor.code} · ${floor.rangeLabel.toUpperCase()}`,
        title: floor.name,
        badge: stats ? `${stats.totalTraders} TRADERS` : floor.code,
        badgeTone: target.floorId === 5 ? 'accent' : 'positive',
        lines: [
          { label: 'Combined PnL', value: stats ? formatSignedUsd(stats.combinedRealizedPnlUsd) : '-' },
          {
            label: 'Crowd',
            value: stats ? `${stats.liveTraders} live · ${stats.humanTraders} humans` : 'Loading...',
          },
          { label: 'Top token', value: stats?.topTokenSymbol ?? 'Multiple' },
        ],
        hint: `Click to ride the elevator into ${floor.code} ${floor.name}`,
      };
    }
    case 'token': {
      return {
        key: `token:${target.tokenAddress}`,
        eyebrow: 'COINGECKO LONG-TAIL TOKEN',
        title: `$${target.symbol.replace(/^\$/, '')}`,
        badge: 'SPOTLIGHT',
        badgeTone: 'accent',
        lines: [{ label: 'Mint', value: shortAddress(target.tokenAddress) }],
        hint: 'Click to spotlight this coin across all 5 floors',
      };
    }
  }
}

function parseInitialHash(): {
  viewMode: CameraViewMode;
  floorId: FloorId;
  wallet: SolanaAddress | null;
} {
  const hash = window.location.hash.replace(/^#/, '');
  if (!hash) {
    return { viewMode: 'tower', floorId: 5, wallet: null };
  }
  const params = new URLSearchParams(hash);
  const walletRaw = params.get('wallet');
  const floorRaw = params.get('floor');
  const wallet = walletRaw ? parseSolanaAddress(walletRaw) : null;
  const parsedFloor = parseFloorId(floorRaw);
  if (parsedFloor) {
    return { viewMode: 'floor', floorId: parsedFloor, wallet };
  }
  const shortFloor = /^f([1-5])$/i.exec(hash);
  if (shortFloor?.[1]) {
    const f = parseFloorId(shortFloor[1]);
    if (f) {
      return { viewMode: 'floor', floorId: f, wallet };
    }
  }
  return { viewMode: 'tower', floorId: 5, wallet };
}

function profileToLocalAvatar(profile: WalletProfile, handle: string): LocalAvatar {
  return {
    wallet: profile.wallet,
    handle: handle || profile.displayName,
    earnedFloor: profile.earnedFloor,
    realizedPnlUsd: profile.realizedPnlUsd,
    topTokenSymbol: profile.topToken?.symbol ?? null,
    species: profile.species,
    accentColor: profile.accentColor,
    mood: profile.mood,
    seed: profile.seed,
  };
}

function bootstrap(): void {
  const stageCanvas = requireEl<HTMLCanvasElement>('stage');
  const hudTopEl = requireEl<HTMLElement>('hud-top');
  const floorBarEl = requireEl<HTMLElement>('floor-bar');
  const floorBannerEl = requireEl<HTMLElement>('floor-banner');
  const rosterPanelEl = requireEl<HTMLElement>('roster-panel');
  const loupeEl = requireEl<HTMLElement>('loupe');
  const drawerScrimEl = requireEl<HTMLElement>('drawer-scrim');
  const walletDrawerEl = requireEl<HTMLElement>('wallet-drawer');
  const shareModalEl = requireEl<HTMLElement>('share-modal');

  const initial = parseInitialHash();
  let viewMode: CameraViewMode = initial.viewMode;
  let viewingFloor: FloorId = initial.floorId;
  let selfProfile: WalletProfile | null = null;
  let selfDetail: WalletDetail | null = null;
  let selfHandle = '';
  let activeSpotlight: TokenSpotlightResponse | null = null;
  let detailRequestSeq = 0;
  let spotlightRequestSeq = 0;

  const detailCache = new Map<SolanaAddress, { readonly detail: WalletDetail; readonly at: number }>();
  const spotlightCache = new Map<
    SolanaAddress,
    { readonly spotlight: TokenSpotlightResponse; readonly at: number }
  >();
  const CLIENT_CACHE_MS = 10 * 60 * 1000;
  const pressedKeys = { left: false, right: false };

  const sound = new SoundEngine();
  const loupe = new LoupeController(loupeEl);
  const shareModal = new ShareCardModal(shareModalEl);

  const drawer = new WalletDrawerController(walletDrawerEl, drawerScrimEl, {
    onJumpToWallet: (wallet) => {
      drawer.close();
      void submitWallet(wallet, '');
    },
  });

  const stage = new TowerStage(stageCanvas, {
    onHover: (target, clientX, clientY) => {
      if (!target) {
        loupe.hide();
        return;
      }
      loupe.show(buildLoupePayload(target), clientX, clientY);
    },
    onSelectNpc: (npc) => {
      inspectNpc(npc);
    },
    onSelectSelf: (avatar) => {
      sound.unlock();
      loupe.hide();
      void openWalletDrawer(
        avatar.wallet,
        avatar.handle,
        avatar.earnedFloor,
        `Your wallet · ${formatSignedUsd(avatar.realizedPnlUsd)}`,
      );
    },
    onEnterFloor: (floorId) => {
      sound.unlock();
      loupe.hide();
      syncEnteredFloor(floorId);
    },
    onSelectToken: (tokenAddress, symbol) => {
      sound.unlock();
      loupe.hide();
      void activateSpotlight(tokenAddress, symbol);
    },
    onAmbientInteract: (index) => {
      sound.unlock();
      if (index === 0 && viewingFloor === 2) {
        sound.playBell();
      } else {
        sound.playReedPluck(index);
      }
    },
  });

  function inspectNpc(npc: NpcTrader): void {
    sound.unlock();
    loupe.hide();
    void openWalletDrawer(
      npc.wallet,
      npc.displayName,
      npc.floorId,
      `${npc.tokenSymbol} ${npc.archetype} · ${formatSignedUsd(npc.realizedPnlUsd)}`,
    );
  }

  const hud = new HudController(
    {
      hudTop: hudTopEl,
      floorBar: floorBarEl,
      floorBanner: floorBannerEl,
      rosterPanel: rosterPanelEl,
    },
    {
      onSubmitWallet: (rawWallet, handle) => {
        sound.unlock();
        void submitWallet(rawWallet, handle);
      },
      onSelectFloor: (floorId) => {
        sound.unlock();
        selectFloor(floorId);
      },
      onToggleTowerView: () => {
        sound.unlock();
        toggleTowerView();
      },
      onSelectToken: (tokenAddress, symbol) => {
        sound.unlock();
        void activateSpotlight(tokenAddress, symbol);
      },
      onClearSpotlight: () => {
        clearSpotlight();
      },
      onSelectTrader: (npc) => {
        inspectNpc(npc);
      },
      onShuffleCrowd: () => {
        sound.unlock();
        stage.shuffleCrowd();
        sound.playBell();
      },
      onToggleSound: () => {
        const next = !sound.isEnabled();
        sound.setEnabled(next);
        hud.setSoundEnabled(next);
        if (next) {
          sound.playBell();
        }
      },
      onOpenShare: () => {
        if (selfProfile) {
          shareModal.open(selfProfile, selfHandle || selfProfile.displayName);
        }
      },
    },
  );

  function syncEnteredFloor(floorId: FloorId): void {
    const previous = viewingFloor;
    const dir: 'up' | 'down' = floorId >= previous ? 'up' : 'down';
    viewMode = 'floor';
    viewingFloor = floorId;
    hud.setViewMode('floor');
    hud.setViewingFloor(floorId, selfProfile?.earnedFloor ?? null);
    sound.playElevator(dir);
    window.history.replaceState(null, '', `#f${floorId}`);
  }

  function toggleTowerView(): void {
    loupe.hide();
    if (viewMode === 'tower') {
      viewMode = 'floor';
      stage.setViewMode('floor', viewingFloor);
      hud.setViewMode('floor');
      hud.setViewingFloor(viewingFloor, selfProfile?.earnedFloor ?? null);
      sound.playElevator('up');
      window.history.replaceState(null, '', `#f${viewingFloor}`);
    } else {
      viewMode = 'tower';
      stage.setViewMode('tower');
      hud.setViewMode('tower');
      sound.playElevator('down');
      window.history.replaceState(null, '', '#tower');
    }
  }

  function selectFloor(nextFloor: FloorId): void {
    const previous = viewingFloor;
    const transition: 'up' | 'down' | null =
      nextFloor > previous ? 'up' : nextFloor < previous ? 'down' : null;

    viewingFloor = nextFloor;
    if (viewMode === 'tower') {
      viewMode = 'floor';
      stage.setViewMode('floor', nextFloor);
      hud.setViewMode('floor');
      sound.playElevator('up');
    } else {
      stage.setFloor(nextFloor, transition);
      if (transition) {
        sound.playElevator(transition);
      }
    }

    hud.setViewingFloor(nextFloor, selfProfile?.earnedFloor ?? null);
    window.history.replaceState(null, '', `#f${nextFloor}`);
  }

  async function submitWallet(rawWallet: string, rawHandle: string): Promise<void> {
    const parsed = parseSolanaAddress(rawWallet);
    if (!parsed) {
      hud.setWalletLoading(false, 'Enter a valid Solana wallet address');
      return;
    }

    hud.setWalletLoading(true, null);
    try {
      const profile = await fetchWalletProfile(parsed);
      const handle = sanitizeText(rawHandle, MAX_HANDLE_LENGTH) || profile.displayName;

      selfProfile = profile;
      selfDetail = null;
      selfHandle = handle;
      viewingFloor = profile.earnedFloor;
      viewMode = 'floor';

      hud.setWalletLoading(false, null);
      hud.setSelfProfile(profile, handle);
      hud.setViewMode('floor');
      hud.setViewingFloor(profile.earnedFloor, profile.earnedFloor);

      stage.setLocalAvatar(profileToLocalAvatar(profile, handle), true);
      sound.playFloorReveal(profile.earnedFloor);

      const floor = FLOORS[profile.earnedFloor];
      const topTokenText = profile.topToken
        ? ` · Top win ${profile.topToken.symbol} ${formatSignedUsd(profile.topToken.realizedPnlUsd)}`
        : '';
      const winRateText =
        profile.winRatePct !== null ? ` · ${profile.winRatePct.toFixed(0)}% win rate` : '';
      hud.showBanner(
        `Landed on ${floor.code} ${floor.name} · ${formatSignedUsd(profile.realizedPnlUsd)} realized${winRateText}${topTokenText}`,
        profile.realizedPnlUsd >= 0 ? 'positive' : 'warning',
      );

      window.history.replaceState(null, '', `#f${profile.earnedFloor}`);

      const walletForDetail = profile.wallet;
      void fetchWalletDetail(walletForDetail)
        .then((detail) => {
          detailCache.set(walletForDetail, { detail, at: Date.now() });
          if (selfProfile?.wallet === walletForDetail) {
            selfDetail = detail;
          }
        })
        .catch(() => {});
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not load wallet from CoinGecko';
      hud.setWalletLoading(false, message);
      hud.showBanner(message, 'warning');
    }
  }

  async function activateSpotlight(rawAddress: string, fallbackSymbol: string): Promise<void> {
    const parsed = parseSolanaAddress(rawAddress);
    if (!parsed) {
      hud.setWalletLoading(false, 'Enter a valid Solana token mint address');
      return;
    }

    if (activeSpotlight && activeSpotlight.tokenAddress === parsed) {
      clearSpotlight();
      return;
    }

    const cached = spotlightCache.get(parsed);
    if (cached && Date.now() - cached.at < CLIENT_CACHE_MS) {
      activeSpotlight = cached.spotlight;
      stage.setSpotlight(cached.spotlight);
      hud.setSpotlight(cached.spotlight, false);
      sound.playBell();
      return;
    }

    const seq = ++spotlightRequestSeq;
    hud.setSpotlight(null, true);
    hud.showBanner(
      `Loading CoinGecko top traders for ${fallbackSymbol ? `$${fallbackSymbol.replace(/^\$/, '')}` : shortAddress(parsed)}...`,
      'neutral',
    );
    try {
      const spotlight = await fetchTokenSpotlight(parsed);
      spotlightCache.set(parsed, { spotlight, at: Date.now() });
      if (seq !== spotlightRequestSeq) {
        return;
      }
      activeSpotlight = spotlight;
      stage.setSpotlight(spotlight);
      hud.setSpotlight(spotlight, false);
      sound.playBell();
    } catch (error) {
      if (seq !== spotlightRequestSeq) {
        return;
      }
      hud.setSpotlight(activeSpotlight, false);
      const message = error instanceof Error ? error.message : 'Could not load token traders';
      hud.showBanner(message, 'warning');
    }
  }

  function clearSpotlight(): void {
    spotlightRequestSeq += 1;
    activeSpotlight = null;
    stage.setSpotlight(null);
    hud.setSpotlight(null, false);
  }

  async function openWalletDrawer(
    wallet: SolanaAddress,
    title: string,
    floorId: FloorId,
    subtitle: string,
  ): Promise<void> {
    const seq = ++detailRequestSeq;
    const isSelf = selfProfile?.wallet === wallet;
    const cached = detailCache.get(wallet);
    if (cached && Date.now() - cached.at < CLIENT_CACHE_MS) {
      drawer.renderDetail(cached.detail, isSelf, selfDetail);
      return;
    }

    drawer.openLoading(title, wallet, floorId, subtitle);
    try {
      const detail = await fetchWalletDetail(wallet);
      detailCache.set(wallet, { detail, at: Date.now() });
      if (isSelf) {
        selfDetail = detail;
      }
      if (seq === detailRequestSeq && drawer.isOpen()) {
        drawer.renderDetail(detail, isSelf, selfDetail);
      }
    } catch (error) {
      if (seq === detailRequestSeq && drawer.isOpen()) {
        const message = error instanceof Error ? error.message : 'Failed to load wallet detail';
        drawer.renderError(wallet, message);
      }
    }
  }

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (drawer.isOpen()) {
        drawer.close();
      } else if (hud.isRosterOpen()) {
        hud.toggleRoster(false);
      } else if (activeSpotlight) {
        clearSpotlight();
      }
      shareModal.close();
      return;
    }
    if (isEditableElement(event.target) || event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }

    const key = event.key.toLowerCase();
    if (key === 't') {
      toggleTowerView();
      return;
    }

    if (key === '1' || key === '2' || key === '3' || key === '4' || key === '5') {
      const floor = parseFloorId(key);
      if (floor) {
        selectFloor(floor);
      }
      return;
    }

    if (key === 'r') {
      hud.toggleRoster();
      return;
    }

    if (viewMode === 'floor') {
      if (key === 'a' || event.key === 'ArrowLeft') {
        pressedKeys.left = true;
        stage.setLocalKeys(pressedKeys);
        return;
      }
      if (key === 'd' || event.key === 'ArrowRight') {
        pressedKeys.right = true;
        stage.setLocalKeys(pressedKeys);
        return;
      }
      if (event.code === 'Space') {
        event.preventDefault();
        sound.unlock();
        stage.localHop();
        sound.playHop();
      }
    }
  });

  window.addEventListener('keyup', (event) => {
    const key = event.key.toLowerCase();
    if (key === 'a' || event.key === 'ArrowLeft') {
      pressedKeys.left = false;
      stage.setLocalKeys(pressedKeys);
    } else if (key === 'd' || event.key === 'ArrowRight') {
      pressedKeys.right = false;
      stage.setLocalKeys(pressedKeys);
    }
  });

  window.addEventListener('blur', () => {
    pressedKeys.left = false;
    pressedKeys.right = false;
    stage.setLocalKeys(pressedKeys);
  });

  stage.setFloor(viewingFloor, null);
  stage.setViewMode(viewMode, viewMode === 'floor' ? viewingFloor : undefined);
  hud.setViewMode(viewMode);
  hud.setViewingFloor(viewingFloor, null);
  hud.setSoundEnabled(false);
  stage.start();

  void fetchFloors()
    .then((floorsData) => {
      for (const floorId of FLOOR_IDS) {
        stage.setNpcs(floorId, floorsData.npcsByFloor[floorId]);
      }
      stage.setFloorStats(floorsData.floorStats);
      stage.setTrendingPools(floorsData.trendingPools);
      hud.setFloorsData(floorsData);
      if (initial.wallet) {
        void submitWallet(initial.wallet, '');
      }
    })
    .catch((error) => {
      const message = error instanceof Error ? error.message : 'Unable to reach tower server';
      hud.showBanner(message, 'warning');
    });
}

bootstrap();
