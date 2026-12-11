import {
  canChatOnFloor,
  FLOOR_IDS,
  FLOORS,
  formatSignedUsd,
  MAX_HANDLE_LENGTH,
  parseFloorId,
  parseSolanaAddress,
  sanitizeText,
  shortAddress,
  type FloorId,
  type OnlinePlayer,
  type ServerWsMessage,
  type SolanaAddress,
  type WalletDetail,
  type WalletProfile,
} from '../shared/domain.ts';
import { SoundEngine } from './audio/sound.ts';
import {
  fetchFloors,
  fetchWalletDetail,
  fetchWalletProfile,
  TowerSocketClient,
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
  if (target.kind === 'npc') {
    const { npc } = target;
    const floor = FLOORS[npc.floorId];
    return {
      key: `npc:${npc.wallet}:${npc.floorId}`,
      eyebrow: `${floor.code} ${floor.name.toUpperCase()} · ${npc.isSample ? 'DEMO PLACEHOLDER' : 'COINGECKO LIVE NPC'}`,
      title: npc.displayName,
      badge: npc.isSample ? `DEMO · ${formatSignedUsd(npc.realizedPnlUsd)}` : formatSignedUsd(npc.realizedPnlUsd),
      badgeTone: npc.isSample ? 'warning' : pnlBadgeTone(npc.realizedPnlUsd),
      lines: [
        { label: 'Wallet', value: npc.isSample ? 'Demo character' : shortAddress(npc.wallet) },
        { label: 'Token', value: `${npc.tokenSymbol} (${npc.tokenName})` },
        { label: 'Trades', value: `${npc.buys}B / ${npc.sells}S${npc.isAutomated ? ' · Auto' : ''}` },
      ],
      hint: npc.isSample
        ? 'Demo placeholder · Paste any Solana wallet for live CoinGecko data'
        : 'Click to load live holdings & recent swaps',
    };
  }

  const { player, isSelf } = target;
  const earned = FLOORS[player.earnedFloor];
  return {
    key: `player:${player.sessionId}:${player.viewingFloor}:${player.isSpectator ? 's' : 'p'}`,
    eyebrow: isSelf
      ? `YOU · EARNED ${earned.code} ${earned.name.toUpperCase()}`
      : `ONLINE TRADER · EARNED ${earned.code}`,
    title: player.handle,
    badge: player.isSpectator ? 'SPECTATING' : formatSignedUsd(player.realizedPnlUsd),
    badgeTone: player.isSpectator ? 'warning' : pnlBadgeTone(player.realizedPnlUsd),
    lines: [
      { label: 'Wallet', value: shortAddress(player.wallet) },
      { label: 'Realized', value: formatSignedUsd(player.realizedPnlUsd) },
      { label: 'Top token', value: player.topTokenSymbol ?? 'None yet' },
    ],
    hint: 'Click to inspect wallet holdings & swaps',
  };
}

function parseInitialHash(): { floorId: FloorId; wallet: SolanaAddress | null } {
  const hash = window.location.hash.replace(/^#/, '');
  if (!hash) {
    return { floorId: 5, wallet: null };
  }
  const params = new URLSearchParams(hash);
  const walletRaw = params.get('wallet');
  const floorRaw = params.get('floor');
  const wallet = walletRaw ? parseSolanaAddress(walletRaw) : null;
  const parsedFloor = parseFloorId(floorRaw);
  if (parsedFloor) {
    return { floorId: parsedFloor, wallet };
  }
  const shortFloor = /^f([1-5])$/i.exec(hash);
  if (shortFloor?.[1]) {
    const f = parseFloorId(shortFloor[1]);
    if (f) {
      return { floorId: f, wallet };
    }
  }
  return { floorId: 5, wallet };
}

function makeOfflineSelfPlayer(
  profile: WalletProfile,
  handle: string,
  viewingFloor: FloorId,
): OnlinePlayer {
  return {
    sessionId: 'local-offline',
    wallet: profile.wallet,
    handle,
    earnedFloor: profile.earnedFloor,
    viewingFloor,
    isSpectator: !canChatOnFloor(profile.earnedFloor, viewingFloor),
    realizedPnlUsd: profile.realizedPnlUsd,
    topTokenSymbol: profile.topToken?.symbol ?? null,
    species: profile.species,
    accentColor: profile.accentColor,
    mood: profile.mood,
    seed: profile.seed,
    x: 0.45,
    facing: 1,
    lastChat: null,
    lastChatAt: 0,
    lastActionAt: 0,
  };
}

function bootstrap(): void {
  const stageCanvas = requireEl<HTMLCanvasElement>('stage');
  const hudTopEl = requireEl<HTMLElement>('hud-top');
  const floorBarEl = requireEl<HTMLElement>('floor-bar');
  const floorBannerEl = requireEl<HTMLElement>('floor-banner');
  const chatDockEl = requireEl<HTMLElement>('chat-dock');
  const loupeEl = requireEl<HTMLElement>('loupe');
  const drawerScrimEl = requireEl<HTMLElement>('drawer-scrim');
  const walletDrawerEl = requireEl<HTMLElement>('wallet-drawer');
  const shareModalEl = requireEl<HTMLElement>('share-modal');

  const initial = parseInitialHash();
  let viewingFloor: FloorId = initial.floorId;
  let selfProfile: WalletProfile | null = null;
  let selfHandle = '';
  let selfSessionId: string | null = null;
  let roomPlayers: OnlinePlayer[] = [];
  let wsConnected = false;
  let detailRequestSeq = 0;

  const detailCache = new Map<SolanaAddress, { readonly detail: WalletDetail; readonly at: number }>();
  const DETAIL_CACHE_MS = 10 * 60 * 1000;
  const pressedKeys = { left: false, right: false };

  const sound = new SoundEngine();
  const loupe = new LoupeController(loupeEl);
  const shareModal = new ShareCardModal(shareModalEl);

  const socket = new TowerSocketClient({
    onStatus: (status) => {
      wsConnected = status === 'connected';
      hud.setConnectionStatus(status);
      if (!wsConnected && selfProfile) {
        const offlineSelf = makeOfflineSelfPlayer(selfProfile, selfHandle, viewingFloor);
        selfSessionId = offlineSelf.sessionId;
        roomPlayers = [offlineSelf];
        stage.setPlayers(roomPlayers, selfSessionId);
      }
    },
    onMessage: (msg) => {
      handleServerMessage(msg);
    },
  });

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
    onSelect: (target) => {
      sound.unlock();
      loupe.hide();
      const wallet = target.kind === 'npc' ? target.npc.wallet : target.player.wallet;
      const title = target.kind === 'npc' ? target.npc.displayName : target.player.handle;
      const floorId = target.kind === 'npc' ? target.npc.floorId : target.player.earnedFloor;
      const subtitle =
        target.kind === 'npc'
          ? `${target.npc.tokenSymbol} trader · ${formatSignedUsd(target.npc.realizedPnlUsd)}`
          : `Online trader · ${formatSignedUsd(target.player.realizedPnlUsd)}`;
      void openWalletDrawer(wallet, title, floorId, subtitle);
    },
    onLocalMove: (x, facing) => {
      if (wsConnected && selfProfile) {
        socket.send({ type: 'move', x, facing });
      }
    },
    onLocalAction: (action) => {
      if (wsConnected && selfProfile) {
        socket.send({ type: 'action', action });
      }
    },
    onReedPluck: (index) => {
      sound.unlock();
      sound.playReedPluck(index);
    },
  });

  const hud = new HudController(
    {
      hudTop: hudTopEl,
      floorBar: floorBarEl,
      floorBanner: floorBannerEl,
      chatDock: chatDockEl,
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
      onSendChat: (text) => {
        sound.unlock();
        sendChat(text);
      },
      onToggleSound: () => {
        const next = !sound.isEnabled();
        sound.setEnabled(next);
        hud.setSoundEnabled(next);
        if (next) {
          sound.playNod();
        }
      },
      onOpenShare: () => {
        if (selfProfile) {
          shareModal.open(selfProfile, selfHandle || selfProfile.displayName);
        }
      },
    },
  );

  function syncStagePlayers(): void {
    stage.setPlayers(roomPlayers, selfSessionId);
  }

  function handleServerMessage(msg: ServerWsMessage): void {
    switch (msg.type) {
      case 'room_state': {
        selfSessionId = msg.selfSessionId;
        roomPlayers = [...msg.players];
        syncStagePlayers();
        hud.setOnlineCounts(msg.onlineCounts);
        hud.setChatHistory(msg.recentChat);
        break;
      }
      case 'player_joined': {
        hud.setOnlineCounts(msg.onlineCounts);
        if (msg.player.viewingFloor === viewingFloor) {
          roomPlayers = roomPlayers.filter((p) => p.sessionId !== msg.player.sessionId);
          roomPlayers.push(msg.player);
          syncStagePlayers();
        }
        break;
      }
      case 'player_left': {
        hud.setOnlineCounts(msg.onlineCounts);
        if (msg.floorId === viewingFloor) {
          roomPlayers = roomPlayers.filter((p) => p.sessionId !== msg.sessionId);
          syncStagePlayers();
        }
        break;
      }
      case 'player_moved': {
        roomPlayers = roomPlayers.map((p) =>
          p.sessionId === msg.sessionId ? { ...p, x: msg.x, facing: msg.facing } : p,
        );
        syncStagePlayers();
        break;
      }
      case 'player_action': {
        if (msg.sessionId !== selfSessionId) {
          stage.triggerRemoteAction(msg.sessionId, msg.action);
        }
        break;
      }
      case 'chat': {
        if (msg.message.floorId === viewingFloor) {
          hud.appendChatMessage(msg.message);
          stage.pushChatBubble(msg.message.sessionId, msg.message.text);
          sound.playChat();
        }
        break;
      }
      case 'error': {
        hud.showBanner(msg.message, 'warning');
        break;
      }
    }
  }

  function selectFloor(nextFloor: FloorId, forceTransition?: 'up' | 'down' | null): void {
    const previous = viewingFloor;
    const transition =
      forceTransition !== undefined
        ? forceTransition
        : nextFloor > previous
          ? 'up'
          : nextFloor < previous
            ? 'down'
            : null;

    viewingFloor = nextFloor;
    stage.setFloor(nextFloor, transition);
    hud.setViewingFloor(nextFloor, selfProfile?.earnedFloor ?? null);

    if (transition) {
      sound.playElevator(transition);
    }

    if (selfProfile) {
      if (wsConnected) {
        socket.send({ type: 'switch_floor', viewingFloor: nextFloor });
      } else {
        const offlineSelf = makeOfflineSelfPlayer(selfProfile, selfHandle, nextFloor);
        selfSessionId = offlineSelf.sessionId;
        roomPlayers = [offlineSelf];
        syncStagePlayers();
      }
    } else {
      roomPlayers = [];
      syncStagePlayers();
      hud.setChatHistory([]);
    }

    const floor = FLOORS[nextFloor];
    if (selfProfile && !canChatOnFloor(selfProfile.earnedFloor, nextFloor)) {
      hud.showBanner(
        `Spectating ${floor.code} ${floor.name} · Earn ${floor.rangeLabel} to unlock chat here`,
        'warning',
      );
    }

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
      const direction: 'up' | 'down' = profile.earnedFloor >= viewingFloor ? 'up' : 'down';

      selfProfile = profile;
      selfHandle = handle;
      viewingFloor = profile.earnedFloor;

      hud.setWalletLoading(false, null);
      hud.setSelfProfile(profile, handle);
      hud.setViewingFloor(profile.earnedFloor, profile.earnedFloor);

      stage.triggerSelfDrop(profile.earnedFloor, direction);
      sound.playFloorReveal(profile.earnedFloor);

      const floor = FLOORS[profile.earnedFloor];
      const topTokenText = profile.topToken
        ? ` · Top win ${profile.topToken.symbol} ${formatSignedUsd(profile.topToken.realizedPnlUsd)}`
        : '';
      hud.showBanner(
        `Landed on ${floor.code} ${floor.name} · ${formatSignedUsd(profile.realizedPnlUsd)} realized${topTokenText}`,
        profile.realizedPnlUsd >= 0 ? 'positive' : 'warning',
      );

      socket.send({
        type: 'join',
        wallet: profile.wallet,
        handle,
        viewingFloor: profile.earnedFloor,
      });

      if (!wsConnected) {
        const offlineSelf = makeOfflineSelfPlayer(profile, handle, profile.earnedFloor);
        selfSessionId = offlineSelf.sessionId;
        roomPlayers = [offlineSelf];
        syncStagePlayers();
      }

      window.history.replaceState(null, '', `#f${profile.earnedFloor}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not load wallet from CoinGecko';
      hud.setWalletLoading(false, message);
      hud.showBanner(message, 'warning');
    }
  }

  function sendChat(text: string): void {
    if (!selfProfile) {
      hud.showBanner('Paste a Solana wallet to join live floor chat', 'warning');
      return;
    }
    if (!canChatOnFloor(selfProfile.earnedFloor, viewingFloor)) {
      const floor = FLOORS[viewingFloor];
      hud.showBanner(`Chat on ${floor.code} ${floor.name} is unlocked at ${floor.rangeLabel}`, 'warning');
      return;
    }
    if (wsConnected) {
      socket.send({ type: 'chat', text });
    } else if (selfSessionId) {
      stage.pushChatBubble(selfSessionId, text);
      hud.appendChatMessage({
        id: `local-${Date.now()}`,
        floorId: viewingFloor,
        sessionId: selfSessionId,
        wallet: selfProfile.wallet,
        handle: selfHandle || selfProfile.displayName,
        earnedFloor: selfProfile.earnedFloor,
        text,
        sentAt: Date.now(),
      });
      sound.playChat();
    }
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
    if (cached && Date.now() - cached.at < DETAIL_CACHE_MS) {
      drawer.renderDetail(cached.detail, isSelf);
      return;
    }

    drawer.openLoading(title, wallet, floorId, subtitle);
    try {
      const detail = await fetchWalletDetail(wallet);
      detailCache.set(wallet, { detail, at: Date.now() });
      if (seq === detailRequestSeq && drawer.isOpen()) {
        drawer.renderDetail(detail, isSelf);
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
      }
      shareModal.close();
      return;
    }
    if (isEditableElement(event.target) || event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }

    const key = event.key.toLowerCase();
    if (key === '1' || key === '2' || key === '3' || key === '4' || key === '5') {
      const floor = parseFloorId(key);
      if (floor) {
        selectFloor(floor);
      }
      return;
    }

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
      return;
    }
    if (key === 'e') {
      sound.unlock();
      stage.localNod();
      sound.playNod();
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
  hud.setViewingFloor(viewingFloor, null);
  hud.setSoundEnabled(false);
  stage.start();
  socket.connect();

  void fetchFloors()
    .then((floorsData) => {
      for (const floorId of FLOOR_IDS) {
        stage.setNpcs(floorId, floorsData.npcsByFloor[floorId]);
      }
      hud.setFloorsData(floorsData);
      hud.setOnlineCounts(floorsData.onlineCounts);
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
