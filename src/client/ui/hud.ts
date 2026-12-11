import {
  FLOOR_IDS,
  FLOORS,
  formatPriceUsd,
  formatRoiPct,
  formatSignedUsd,
  formatUsd,
  MAX_HANDLE_LENGTH,
  sanitizeText,
  type CameraViewMode,
  type FloorId,
  type FloorsResponse,
  type FloorStats,
  type NpcTrader,
  type TokenSpotlightResponse,
  type TraderArchetype,
  type TrendingPoolSummary,
  type WalletProfile,
} from '../../shared/domain.ts';

export type BannerTone = 'neutral' | 'positive' | 'warning';

export type RosterSortKey = 'pnl' | 'roi' | 'volume' | 'trades';

export type TopInputMode = 'wallet' | 'token';

export interface HudCallbacks {
  readonly onSubmitWallet: (rawWallet: string, handle: string) => void;
  readonly onSelectFloor: (floorId: FloorId) => void;
  readonly onToggleTowerView: () => void;
  readonly onSelectToken: (tokenAddress: string, symbol: string) => void;
  readonly onClearSpotlight: () => void;
  readonly onSelectTrader: (npc: NpcTrader) => void;
  readonly onShuffleCrowd?: () => void;
  readonly onToggleSound: () => void;
  readonly onOpenShare: () => void;
}

export interface HudElements {
  readonly hudTop: HTMLElement;
  readonly floorBar: HTMLElement;
  readonly floorBanner: HTMLElement;
  readonly rosterPanel: HTMLElement;
}

interface FloorButtonRefs {
  readonly button: HTMLButtonElement;
  readonly countEl: HTMLElement;
  readonly yourBadgeEl: HTMLElement;
}

const MAX_ROSTER_TRADERS = 100;
const MAX_TRENDING_PILLS = 5;
const FLOOR_IDS_DESC: readonly FloorId[] = [5, 4, 3, 2, 1] as const;

const ROSTER_SORT_OPTIONS: readonly { readonly key: RosterSortKey; readonly label: string }[] = [
  { key: 'pnl', label: 'PnL' },
  { key: 'roi', label: 'ROI' },
  { key: 'volume', label: 'Volume' },
  { key: 'trades', label: 'Trades' },
];

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) {
    el.className = className;
  }
  if (text !== undefined) {
    el.textContent = text;
  }
  return el;
}

function archetypeSlug(archetype: TraderArchetype): string {
  switch (archetype) {
    case 'Sniper':
      return 'sniper';
    case 'Whale':
      return 'whale';
    case 'Active Flipper':
      return 'active-flipper';
    case 'Diamond Hands':
      return 'diamond-hands';
    case 'Auto Bot':
      return 'auto-bot';
  }
}

function pnlTone(value: number): 'positive' | 'danger' | 'neutral' {
  if (value > 0) {
    return 'positive';
  }
  if (value < 0) {
    return 'danger';
  }
  return 'neutral';
}

function formatTokenTicker(symbol: string): string {
  const trimmed = symbol.trim();
  if (!trimmed) {
    return '$SOL';
  }
  return trimmed.startsWith('$') ? trimmed : `$${trimmed}`;
}

function formatCompactPct(value: number): string {
  if (!Number.isFinite(value)) {
    return '';
  }
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(0)}%`;
}

function deriveFloorStats(npcs: readonly NpcTrader[]): FloorStats {
  let liveTraders = 0;
  let humanTraders = 0;
  let botTraders = 0;
  let combinedRealizedPnlUsd = 0;

  for (const npc of npcs) {
    if (!npc.isSample) {
      liveTraders += 1;
    }
    if (npc.isAutomated) {
      botTraders += 1;
    } else {
      humanTraders += 1;
    }
    combinedRealizedPnlUsd += npc.realizedPnlUsd;
  }

  return {
    totalTraders: npcs.length,
    liveTraders,
    humanTraders,
    botTraders,
    combinedRealizedPnlUsd,
    topTokenSymbol: npcs[0]?.tokenSymbol ?? null,
  };
}

function compareTraders(a: NpcTrader, b: NpcTrader, sortKey: RosterSortKey): number {
  switch (sortKey) {
    case 'pnl':
      return b.realizedPnlUsd - a.realizedPnlUsd;
    case 'roi': {
      const aRoi = a.roiPct ?? Number.NEGATIVE_INFINITY;
      const bRoi = b.roiPct ?? Number.NEGATIVE_INFINITY;
      return bRoi - aRoi || b.realizedPnlUsd - a.realizedPnlUsd;
    }
    case 'volume': {
      const aVol = a.totalBuyUsd + a.totalSellUsd;
      const bVol = b.totalBuyUsd + b.totalSellUsd;
      return bVol - aVol || b.realizedPnlUsd - a.realizedPnlUsd;
    }
    case 'trades': {
      const aTrades = a.buys + a.sells;
      const bTrades = b.buys + b.sells;
      return bTrades - aTrades || b.realizedPnlUsd - a.realizedPnlUsd;
    }
  }
}

export class HudController {
  private readonly callbacks: HudCallbacks;

  private readonly walletModeBtn: HTMLButtonElement;
  private readonly tokenModeBtn: HTMLButtonElement;
  private readonly handleInput: HTMLInputElement;
  private readonly walletInput: HTMLInputElement;
  private readonly submitBtn: HTMLButtonElement;
  private readonly walletErrorEl: HTMLElement;
  private readonly presetsWrap: HTMLElement;
  private readonly selfChipEl: HTMLElement;
  private readonly selfChipFloorEl: HTMLElement;
  private readonly selfChipPnlEl: HTMLElement;
  private readonly shareBtn: HTMLButtonElement;
  private readonly soundBtn: HTMLButtonElement;

  private readonly towerViewBtn: HTMLButtonElement;
  private readonly floorButtons = new Map<FloorId, FloorButtonRefs>();
  private readonly floorSummaryCountEl: HTMLElement;
  private readonly floorSummaryPnlEl: HTMLElement;
  private readonly rosterToggleBtn: HTMLButtonElement;

  private readonly floorBannerEl: HTMLElement;
  private bannerRevertTimer: number | null = null;

  private readonly rosterPanelEl: HTMLElement;
  private readonly rosterFloorCodeEl: HTMLElement;
  private readonly rosterTitleEl: HTMLElement;
  private readonly rosterStatsEl: HTMLElement;
  private readonly rosterSortButtons = new Map<RosterSortKey, HTMLButtonElement>();
  private readonly rosterHumansBtn: HTMLButtonElement;
  private readonly rosterSearchInput: HTMLInputElement;
  private readonly rosterListEl: HTMLElement;

  private floorsData: FloorsResponse | null = null;
  private selfProfile: WalletProfile | null = null;
  private inputMode: TopInputMode = 'wallet';
  private viewMode: CameraViewMode = 'floor';
  private viewingFloor: FloorId = 2;
  private earnedFloor: FloorId | null = null;
  private spotlight: TokenSpotlightResponse | null = null;
  private spotlightLoading = false;
  private rosterOpen = false;
  private rosterSort: RosterSortKey = 'pnl';
  private rosterHumansOnly = false;
  private rosterQuery = '';

  constructor(elements: HudElements, callbacks: HudCallbacks) {
    this.callbacks = callbacks;
    this.floorBannerEl = elements.floorBanner;
    this.rosterPanelEl = elements.rosterPanel;

    elements.hudTop.replaceChildren();

    const brandGroup = createEl('div', 'hud-brand-group');
    const brand = createEl('button', 'hud-brand');
    brand.type = 'button';
    brand.title = 'Toggle 5-story Tower View';
    brand.addEventListener('click', () => this.callbacks.onToggleTowerView());
    const brandLogo = createEl('img', 'hud-brand-logo');
    brandLogo.src = '/logo.png';
    brandLogo.alt = '';
    brandLogo.width = 26;
    brandLogo.height = 26;
    brand.append(brandLogo, createEl('span', undefined, 'BLEPBLEP'));
    brandGroup.appendChild(brand);

    const centerWrap = createEl('div', 'hud-center');

    const walletForm = createEl('form', 'hud-wallet-form');
    walletForm.noValidate = true;

    const modeToggle = createEl('div', 'hud-mode-toggle');
    modeToggle.setAttribute('role', 'group');
    modeToggle.setAttribute('aria-label', 'Search mode');

    this.walletModeBtn = createEl('button', 'hud-mode-btn is-active', 'Wallet');
    this.walletModeBtn.type = 'button';
    this.walletModeBtn.setAttribute('aria-pressed', 'true');
    this.walletModeBtn.addEventListener('click', () => this.setInputMode('wallet'));

    this.tokenModeBtn = createEl('button', 'hud-mode-btn', 'Token');
    this.tokenModeBtn.type = 'button';
    this.tokenModeBtn.setAttribute('aria-pressed', 'false');
    this.tokenModeBtn.addEventListener('click', () => this.setInputMode('token'));

    modeToggle.append(this.walletModeBtn, this.tokenModeBtn);

    this.handleInput = createEl('input', 'hud-input hud-handle-input');
    this.handleInput.type = 'text';
    this.handleInput.name = 'handle';
    this.handleInput.placeholder = 'Handle';
    this.handleInput.maxLength = MAX_HANDLE_LENGTH;
    this.handleInput.autocomplete = 'off';
    this.handleInput.setAttribute('aria-label', 'Trader handle');

    this.walletInput = createEl('input', 'hud-input hud-wallet-input');
    this.walletInput.type = 'text';
    this.walletInput.name = 'wallet';
    this.walletInput.placeholder = 'Paste Solana wallet address...';
    this.walletInput.spellcheck = false;
    this.walletInput.autocomplete = 'off';
    this.walletInput.setAttribute('aria-label', 'Solana wallet address');

    this.submitBtn = createEl('button', 'hud-btn hud-btn-go', 'Go');
    this.submitBtn.type = 'submit';

    const stopKeyPropagation = (event: KeyboardEvent): void => {
      event.stopPropagation();
    };
    this.handleInput.addEventListener('keydown', stopKeyPropagation);
    this.walletInput.addEventListener('keydown', stopKeyPropagation);

    walletForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const raw = this.walletInput.value.trim();
      if (this.inputMode === 'token') {
        if (!raw) {
          this.setWalletLoading(false, 'Paste a Solana token address to spotlight.');
          this.walletInput.focus();
          return;
        }
        this.setWalletLoading(false, null);
        this.callbacks.onSelectToken(raw, '');
        return;
      }

      const cleanHandle = sanitizeText(this.handleInput.value, MAX_HANDLE_LENGTH);
      if (!raw) {
        this.setWalletLoading(false, 'Paste a Solana wallet address or pick a preset.');
        this.walletInput.focus();
        return;
      }
      this.callbacks.onSubmitWallet(raw, cleanHandle);
    });

    walletForm.append(modeToggle, this.handleInput, this.walletInput, this.submitBtn);

    this.walletErrorEl = createEl('div', 'hud-wallet-error');
    this.walletErrorEl.hidden = true;

    this.presetsWrap = createEl('div', 'hud-presets');
    this.presetsWrap.setAttribute('aria-label', 'Sample trader wallets');

    centerWrap.append(walletForm, this.presetsWrap, this.walletErrorEl);

    const controls = createEl('div', 'hud-controls');

    this.selfChipEl = createEl('div', 'hud-self-chip');
    this.selfChipEl.hidden = true;
    this.selfChipFloorEl = createEl('span', 'hud-self-floor');
    this.selfChipPnlEl = createEl('span', 'hud-self-pnl');
    this.selfChipEl.append(this.selfChipFloorEl, this.selfChipPnlEl);

    this.shareBtn = createEl('button', 'hud-btn hud-btn-share', 'Share Card');
    this.shareBtn.type = 'button';
    this.shareBtn.disabled = true;
    this.shareBtn.title = 'Generate a shareable PNG rank card';
    this.shareBtn.addEventListener('click', () => {
      if (this.selfProfile) {
        this.callbacks.onOpenShare();
      }
    });

    this.soundBtn = createEl('button', 'hud-btn hud-btn-sound', 'SFX ON');
    this.soundBtn.type = 'button';
    this.soundBtn.setAttribute('aria-pressed', 'true');
    this.soundBtn.addEventListener('click', () => this.callbacks.onToggleSound());

    controls.append(this.selfChipEl, this.shareBtn, this.soundBtn);
    elements.hudTop.append(brandGroup, centerWrap, controls);

    elements.floorBar.replaceChildren();

    this.towerViewBtn = createEl('button', 'floor-tower-btn', 'TOWER VIEW');
    this.towerViewBtn.type = 'button';
    this.towerViewBtn.setAttribute('aria-pressed', 'false');
    this.towerViewBtn.title = 'Toggle 5-story Tower View (T)';
    this.towerViewBtn.addEventListener('click', () => this.callbacks.onToggleTowerView());
    elements.floorBar.appendChild(this.towerViewBtn);

    for (const floorId of FLOOR_IDS) {
      const spec = FLOORS[floorId];
      const btn = createEl('button', 'floor-tab');
      btn.type = 'button';
      btn.dataset.floor = String(floorId);
      btn.style.setProperty('--floor-accent', spec.accentHex);
      btn.style.setProperty('--floor-soft', spec.softHex);

      const dot = createEl('span', 'floor-tab-dot');
      dot.setAttribute('aria-hidden', 'true');

      const code = createEl('span', 'floor-tab-code', spec.code);
      const name = createEl('span', 'floor-tab-name', spec.name);
      const range = createEl('span', 'floor-tab-range', spec.rangeLabel);

      const countEl = createEl('span', 'floor-tab-count', '0');
      countEl.title = 'Live traders on this floor';

      const yourBadgeEl = createEl('span', 'floor-your-badge', 'YOUR FLOOR');
      yourBadgeEl.hidden = true;

      btn.append(dot, code, name, range, countEl, yourBadgeEl);
      btn.addEventListener('click', () => this.callbacks.onSelectFloor(floorId));

      elements.floorBar.appendChild(btn);
      this.floorButtons.set(floorId, {
        button: btn,
        countEl,
        yourBadgeEl,
      });
    }

    const floorBarActions = createEl('div', 'floor-bar-actions');

    const floorSummaryChip = createEl('div', 'floor-summary-chip');
    this.floorSummaryCountEl = createEl('span', 'floor-summary-count', '0 traders');
    const summarySep = createEl('span', 'floor-summary-sep', '·');
    summarySep.setAttribute('aria-hidden', 'true');
    this.floorSummaryPnlEl = createEl('span', 'floor-summary-pnl', '$0');
    floorSummaryChip.append(this.floorSummaryCountEl, summarySep, this.floorSummaryPnlEl);

    this.rosterToggleBtn = createEl('button', 'roster-toggle-btn', 'TRADER ROSTER (0)');
    this.rosterToggleBtn.type = 'button';
    this.rosterToggleBtn.setAttribute('aria-expanded', 'false');
    this.rosterToggleBtn.setAttribute('aria-controls', elements.rosterPanel.id || 'roster-panel');
    this.rosterToggleBtn.title = 'Toggle floor trader leaderboard (R)';
    this.rosterToggleBtn.addEventListener('click', () => this.toggleRoster());

    floorBarActions.append(floorSummaryChip, this.rosterToggleBtn);
    elements.floorBar.appendChild(floorBarActions);

    elements.rosterPanel.replaceChildren();
    elements.rosterPanel.hidden = true;

    const rosterHead = createEl('div', 'roster-head');
    const rosterHeadLeft = createEl('div', 'roster-head-left');
    this.rosterFloorCodeEl = createEl('span', 'roster-floor-code', 'F2');
    this.rosterTitleEl = createEl('h2', 'roster-title', 'Lobby Roster');
    rosterHeadLeft.append(this.rosterFloorCodeEl, this.rosterTitleEl);

    const rosterHeadActions = createEl('div', 'roster-head-actions');
    const shuffleBtn = createEl('button', 'roster-shuffle-btn', 'Shuffle crowd');
    shuffleBtn.type = 'button';
    shuffleBtn.title = 'Rotate 10 new traders from this floor onto the stage';
    shuffleBtn.addEventListener('click', () => {
      this.callbacks.onShuffleCrowd?.();
    });

    const rosterCloseBtn = createEl('button', 'roster-close-btn', '×');
    rosterCloseBtn.type = 'button';
    rosterCloseBtn.setAttribute('aria-label', 'Close trader roster');
    rosterCloseBtn.addEventListener('click', () => this.toggleRoster(false));
    rosterHeadActions.append(shuffleBtn, rosterCloseBtn);
    rosterHead.append(rosterHeadLeft, rosterHeadActions);

    this.rosterStatsEl = createEl('div', 'roster-stats-strip');

    this.rosterSearchInput = createEl('input', 'roster-search-input');
    this.rosterSearchInput.type = 'search';
    this.rosterSearchInput.placeholder = 'Filter by wallet, token, or archetype...';
    this.rosterSearchInput.setAttribute('aria-label', 'Filter floor traders');
    this.rosterSearchInput.addEventListener('keydown', (event) => {
      event.stopPropagation();
    });
    this.rosterSearchInput.addEventListener('input', () => {
      this.rosterQuery = this.rosterSearchInput.value.trim().toLowerCase();
      this.renderRoster();
    });

    const rosterControls = createEl('div', 'roster-controls');
    const sortGroup = createEl('div', 'roster-sort-group');
    sortGroup.setAttribute('role', 'group');
    sortGroup.setAttribute('aria-label', 'Sort traders by');

    for (const option of ROSTER_SORT_OPTIONS) {
      const pill = createEl('button', 'roster-sort-pill', option.label);
      pill.type = 'button';
      const isDefault = option.key === this.rosterSort;
      pill.classList.toggle('is-active', isDefault);
      pill.setAttribute('aria-pressed', String(isDefault));
      pill.addEventListener('click', () => {
        if (this.rosterSort === option.key) {
          return;
        }
        this.rosterSort = option.key;
        this.syncRosterControlStates();
        this.renderRoster();
      });
      sortGroup.appendChild(pill);
      this.rosterSortButtons.set(option.key, pill);
    }

    this.rosterHumansBtn = createEl('button', 'roster-filter-pill', 'Humans only');
    this.rosterHumansBtn.type = 'button';
    this.rosterHumansBtn.setAttribute('aria-pressed', 'false');
    this.rosterHumansBtn.addEventListener('click', () => {
      this.rosterHumansOnly = !this.rosterHumansOnly;
      this.syncRosterControlStates();
      this.renderRoster();
    });

    rosterControls.append(sortGroup, this.rosterHumansBtn);

    this.rosterListEl = createEl('div', 'roster-list');
    this.rosterListEl.setAttribute('role', 'list');

    elements.rosterPanel.append(
      rosterHead,
      this.rosterStatsEl,
      this.rosterSearchInput,
      rosterControls,
      this.rosterListEl,
    );

    this.setViewingFloor(2, null);
    this.setSoundEnabled(true);
  }

  setFloorsData(data: FloorsResponse): void {
    this.floorsData = data;

    this.presetsWrap.replaceChildren();
    if (data.presets.length > 0) {
      this.presetsWrap.appendChild(createEl('span', 'hud-presets-label', 'Samples:'));
      for (const preset of data.presets) {
        const pill = createEl('button', 'hud-preset-pill');
        pill.type = 'button';
        const floor = FLOORS[preset.floorHint];
        pill.style.setProperty('--preset-accent', floor.accentHex);

        const code = createEl('span', 'hud-preset-code', floor.code);
        const label = createEl('span', 'hud-preset-name', preset.label);
        pill.append(code, label);
        pill.title = `${preset.label} (${preset.wallet})`;

        pill.addEventListener('click', () => {
          this.setInputMode('wallet');
          this.walletInput.value = preset.wallet;
          const handle = sanitizeText(this.handleInput.value, MAX_HANDLE_LENGTH);
          this.callbacks.onSubmitWallet(preset.wallet, handle);
        });
        this.presetsWrap.appendChild(pill);
      }
    }

    this.syncFloorBar();
    this.renderBanner();
    this.renderRoster();
  }

  setSelfProfile(profile: WalletProfile | null, handle: string): void {
    this.selfProfile = profile;
    if (handle && document.activeElement !== this.handleInput) {
      this.handleInput.value = handle;
    }

    if (!profile) {
      this.selfChipEl.hidden = true;
      this.shareBtn.disabled = true;
      this.earnedFloor = null;
      this.syncFloorBar();
      return;
    }

    if (this.inputMode === 'wallet' && document.activeElement !== this.walletInput) {
      this.walletInput.value = profile.wallet;
    }

    this.earnedFloor = profile.earnedFloor;
    const floor = FLOORS[profile.earnedFloor];
    this.selfChipEl.hidden = false;
    this.selfChipFloorEl.textContent = floor.code;
    this.selfChipFloorEl.style.backgroundColor = floor.accentHex;
    this.selfChipPnlEl.textContent = formatSignedUsd(profile.realizedPnlUsd);
    this.selfChipPnlEl.dataset.tone = pnlTone(profile.realizedPnlUsd);
    this.shareBtn.disabled = false;

    this.syncFloorBar();
  }

  setViewMode(mode: CameraViewMode): void {
    this.viewMode = mode;
    this.towerViewBtn.classList.toggle('is-active', mode === 'tower');
    this.towerViewBtn.setAttribute('aria-pressed', String(mode === 'tower'));

    this.syncFloorBar();
    this.renderBanner();
    this.renderRoster();
  }

  setViewingFloor(floorId: FloorId, earnedFloor: FloorId | null): void {
    this.viewingFloor = floorId;
    this.earnedFloor = earnedFloor;

    document.documentElement.dataset.floor = String(floorId);

    this.syncFloorBar();
    this.renderBanner();
    this.renderRoster();
  }

  setSpotlight(spotlight: TokenSpotlightResponse | null, loading = false): void {
    this.spotlight = spotlight;
    this.spotlightLoading = loading;

    this.syncFloorBar();
    this.renderBanner();
    this.renderRoster();
  }

  setSoundEnabled(enabled: boolean): void {
    this.soundBtn.textContent = enabled ? 'SFX ON' : 'MUTED';
    this.soundBtn.classList.toggle('is-active', enabled);
    this.soundBtn.setAttribute('aria-pressed', String(enabled));
    this.soundBtn.title = enabled ? 'Mute audio cues' : 'Enable audio cues';
  }

  setWalletLoading(loading: boolean, error?: string | null): void {
    this.submitBtn.disabled = loading;
    this.submitBtn.textContent = loading ? '...' : 'Go';
    this.walletInput.disabled = loading;

    if (error && error.trim().length > 0) {
      this.walletErrorEl.textContent = error;
      this.walletErrorEl.hidden = false;
    } else {
      this.walletErrorEl.textContent = '';
      this.walletErrorEl.hidden = true;
    }
  }

  toggleRoster(force?: boolean): void {
    const next = force !== undefined ? force : !this.rosterOpen;
    this.rosterOpen = next;
    this.rosterToggleBtn.classList.toggle('is-active', next);
    this.rosterToggleBtn.setAttribute('aria-expanded', String(next));

    if (next) {
      this.renderRoster();
      this.rosterPanelEl.hidden = false;
      window.requestAnimationFrame(() => {
        if (this.rosterOpen) {
          this.rosterPanelEl.classList.add('is-open');
        }
      });
    } else {
      this.rosterPanelEl.classList.remove('is-open');
      this.rosterPanelEl.hidden = true;
    }
  }

  isRosterOpen(): boolean {
    return this.rosterOpen;
  }

  showBanner(text: string, tone: BannerTone = 'neutral'): void {
    if (this.bannerRevertTimer !== null) {
      window.clearTimeout(this.bannerRevertTimer);
    }

    this.floorBannerEl.replaceChildren();
    this.floorBannerEl.dataset.tone = tone;
    this.floorBannerEl.dataset.spotlight = 'false';

    const badgeText =
      this.viewMode === 'tower'
        ? 'TOWER VIEW'
        : `${FLOORS[this.viewingFloor].code} · ${FLOORS[this.viewingFloor].name}`;
    this.floorBannerEl.append(
      createEl('span', 'floor-banner-badge', badgeText),
      createEl('span', 'floor-banner-text', text),
    );

    this.bannerRevertTimer = window.setTimeout(() => {
      this.bannerRevertTimer = null;
      this.renderBanner();
    }, 5000);
  }

  private setInputMode(mode: TopInputMode): void {
    if (this.inputMode === mode) {
      return;
    }
    this.inputMode = mode;
    const isWallet = mode === 'wallet';

    this.walletModeBtn.classList.toggle('is-active', isWallet);
    this.walletModeBtn.setAttribute('aria-pressed', String(isWallet));
    this.tokenModeBtn.classList.toggle('is-active', !isWallet);
    this.tokenModeBtn.setAttribute('aria-pressed', String(!isWallet));

    this.handleInput.hidden = !isWallet;
    this.walletInput.placeholder = isWallet
      ? 'Paste Solana wallet address...'
      : 'Paste Solana token address to spotlight...';
    this.walletInput.setAttribute(
      'aria-label',
      isWallet ? 'Solana wallet address' : 'Solana token address',
    );
    this.walletInput.value = isWallet ? (this.selfProfile?.wallet ?? '') : '';
    this.setWalletLoading(false, null);
  }

  private getFloorStats(floorId: FloorId): FloorStats {
    const npcs = this.floorsData?.npcsByFloor[floorId] ?? [];
    return this.floorsData?.floorStats?.[floorId] ?? deriveFloorStats(npcs);
  }

  private getRosterNpcs(): readonly NpcTrader[] {
    if (this.spotlight) {
      if (this.viewMode === 'tower') {
        return this.spotlight.traders;
      }
      return this.spotlight.traders.filter((npc) => npc.floorId === this.viewingFloor);
    }
    if (this.viewMode === 'tower') {
      if (!this.floorsData) {
        return [];
      }
      const all: NpcTrader[] = [];
      for (const floorId of FLOOR_IDS_DESC) {
        all.push(...this.floorsData.npcsByFloor[floorId]);
      }
      return all;
    }
    return this.floorsData?.npcsByFloor[this.viewingFloor] ?? [];
  }

  private getActiveSummaryStats(): FloorStats {
    if (this.spotlight) {
      return deriveFloorStats(this.getRosterNpcs());
    }
    if (this.viewMode === 'tower') {
      let totalTraders = 0;
      let liveTraders = 0;
      let humanTraders = 0;
      let botTraders = 0;
      let combinedRealizedPnlUsd = 0;
      for (const floorId of FLOOR_IDS) {
        const st = this.getFloorStats(floorId);
        totalTraders += st.totalTraders;
        liveTraders += st.liveTraders;
        humanTraders += st.humanTraders;
        botTraders += st.botTraders;
        combinedRealizedPnlUsd += st.combinedRealizedPnlUsd;
      }
      return {
        totalTraders,
        liveTraders,
        humanTraders,
        botTraders,
        combinedRealizedPnlUsd,
        topTokenSymbol: this.floorsData?.trendingPools[0]?.symbol ?? null,
      };
    }
    return this.getFloorStats(this.viewingFloor);
  }

  private renderBanner(): void {
    if (this.bannerRevertTimer !== null) {
      window.clearTimeout(this.bannerRevertTimer);
      this.bannerRevertTimer = null;
    }

    this.floorBannerEl.replaceChildren();

    if (this.spotlightLoading) {
      this.floorBannerEl.dataset.tone = 'warning';
      this.floorBannerEl.dataset.spotlight = 'true';
      const bar = createEl('div', 'spotlight-active-bar');
      bar.append(
        createEl('span', 'floor-banner-badge spotlight-badge', 'SPOTLIGHT'),
        createEl('span', 'floor-banner-text', 'Loading token traders across all 5 floors...'),
      );
      this.floorBannerEl.appendChild(bar);
      return;
    }

    if (this.spotlight) {
      this.floorBannerEl.dataset.tone = 'warning';
      this.floorBannerEl.dataset.spotlight = 'true';
      const bar = createEl('div', 'spotlight-active-bar');

      const ticker = formatTokenTicker(this.spotlight.symbol);
      const count = this.spotlight.traders.length;
      const floorBreakdown = FLOOR_IDS_DESC.filter(
        (id) => (this.spotlight?.countsByFloor[id] ?? 0) > 0,
      )
        .map((id) => `F${id}: ${this.spotlight?.countsByFloor[id] ?? 0}`)
        .join(' · ');

      const summaryParts = [
        ticker,
        `${count} live trader${count === 1 ? '' : 's'}`,
        `${formatSignedUsd(this.spotlight.combinedRealizedPnlUsd)} combined`,
      ];
      if (floorBreakdown) {
        summaryParts.push(floorBreakdown);
      }

      const clearBtn = createEl('button', 'spotlight-clear-btn', 'Clear ×');
      clearBtn.type = 'button';
      clearBtn.addEventListener('click', () => this.callbacks.onClearSpotlight());

      bar.append(
        createEl('span', 'floor-banner-badge spotlight-badge', 'SPOTLIGHT'),
        createEl('span', 'spotlight-active-meta', summaryParts.join(' · ')),
        clearBtn,
      );
      this.floorBannerEl.appendChild(bar);
      return;
    }

    this.floorBannerEl.dataset.spotlight = 'false';

    if (this.viewMode === 'tower') {
      this.floorBannerEl.dataset.tone = 'neutral';
      this.floorBannerEl.append(
        createEl('span', 'floor-banner-badge', 'TOWER VIEW'),
        createEl(
          'span',
          'floor-banner-text',
          '5-Story Solana Trader Tower · Click any floor to ride the elevator, or spotlight a trending token:',
        ),
      );
    } else {
      const floor = FLOORS[this.viewingFloor];
      let text: string;
      if (this.earnedFloor === null) {
        this.floorBannerEl.dataset.tone = 'neutral';
        text = floor.tagline;
      } else if (this.earnedFloor === this.viewingFloor) {
        this.floorBannerEl.dataset.tone = 'positive';
        text = `Your earned floor (${floor.rangeLabel}) · ${floor.tagline}`;
      } else {
        this.floorBannerEl.dataset.tone = 'neutral';
        text = `Exploring ${floor.code} (${floor.rangeLabel}) · ${floor.tagline}`;
      }
      this.floorBannerEl.append(
        createEl('span', 'floor-banner-badge', `${floor.code} · ${floor.name}`),
        createEl('span', 'floor-banner-text', text),
      );
    }

    const pools = this.floorsData?.trendingPools.slice(0, MAX_TRENDING_PILLS) ?? [];
    if (pools.length > 0) {
      this.floorBannerEl.appendChild(this.buildTrendingPills(pools));
    }
  }

  private buildTrendingPills(pools: readonly TrendingPoolSummary[]): HTMLElement {
    const wrap = createEl('div', 'spotlight-pills');
    wrap.setAttribute('aria-label', 'Trending tokens to spotlight');

    for (const pool of pools) {
      const pill = createEl('button', 'spotlight-pill');
      pill.type = 'button';
      const ticker = formatTokenTicker(pool.symbol);
      pill.title = `Spotlight ${pool.name} (${ticker}) · 24h Vol ${formatUsd(pool.volume24hUsd)}`;
      pill.appendChild(createEl('span', 'spotlight-pill-sym', ticker));

      const pctText = formatCompactPct(pool.priceChange24hPct);
      if (pctText) {
        const changeEl = createEl('span', 'spotlight-pill-change', pctText);
        changeEl.dataset.tone = pnlTone(pool.priceChange24hPct);
        pill.appendChild(changeEl);
      }

      pill.addEventListener('click', () => {
        this.callbacks.onSelectToken(pool.tokenAddress, pool.symbol);
      });
      wrap.appendChild(pill);
    }

    return wrap;
  }

  private syncFloorBar(): void {
    const isTower = this.viewMode === 'tower';
    this.towerViewBtn.classList.toggle('is-active', isTower);
    this.towerViewBtn.setAttribute('aria-pressed', String(isTower));

    for (const floorId of FLOOR_IDS) {
      const refs = this.floorButtons.get(floorId);
      if (!refs) {
        continue;
      }
      const isViewing = !isTower && floorId === this.viewingFloor;
      const isEarned = this.earnedFloor !== null && floorId === this.earnedFloor;
      const stats = this.getFloorStats(floorId);

      refs.countEl.textContent = String(stats.totalTraders);
      refs.button.classList.toggle('is-active', isViewing);
      refs.button.classList.toggle('is-earned', isEarned);
      refs.button.setAttribute('aria-current', isViewing ? 'page' : 'false');
      refs.yourBadgeEl.hidden = !isEarned;
    }

    const summary = this.getActiveSummaryStats();
    const rosterCount = Math.min(MAX_ROSTER_TRADERS, this.getRosterNpcs().length);
    this.floorSummaryCountEl.textContent = `${summary.totalTraders} trader${summary.totalTraders === 1 ? '' : 's'}`;
    this.floorSummaryPnlEl.textContent = formatSignedUsd(summary.combinedRealizedPnlUsd);
    this.floorSummaryPnlEl.dataset.tone = pnlTone(summary.combinedRealizedPnlUsd);
    this.rosterToggleBtn.textContent = this.spotlight
      ? `SPOTLIGHT (${rosterCount})`
      : `ROSTER (${rosterCount})`;
  }

  private syncRosterControlStates(): void {
    for (const [key, btn] of this.rosterSortButtons.entries()) {
      const active = key === this.rosterSort;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
    this.rosterHumansBtn.classList.toggle('is-active', this.rosterHumansOnly);
    this.rosterHumansBtn.setAttribute('aria-pressed', String(this.rosterHumansOnly));
  }

  private renderRoster(): void {
    const floor = FLOORS[this.viewingFloor];
    const npcs = this.getRosterNpcs();
    const stats = this.spotlight || this.viewMode === 'tower'
      ? deriveFloorStats(npcs)
      : this.getFloorStats(this.viewingFloor);

    if (this.spotlight) {
      const ticker = formatTokenTicker(this.spotlight.symbol);
      if (this.viewMode === 'tower') {
        this.rosterFloorCodeEl.textContent = 'SPOT';
        this.rosterTitleEl.textContent = `${ticker} All Floors`;
      } else {
        this.rosterFloorCodeEl.textContent = floor.code;
        this.rosterTitleEl.textContent = `${ticker} on ${floor.name}`;
      }
    } else if (this.viewMode === 'tower') {
      this.rosterFloorCodeEl.textContent = 'F1-F5';
      this.rosterTitleEl.textContent = 'Tower Roster';
    } else {
      this.rosterFloorCodeEl.textContent = floor.code;
      this.rosterTitleEl.textContent = `${floor.name} Roster`;
    }

    this.rosterStatsEl.replaceChildren();
    const liveSpan = createEl('span', 'roster-stat-item', `${stats.liveTraders} live`);
    const sep1 = createEl('span', 'roster-stat-sep', '·');
    sep1.setAttribute('aria-hidden', 'true');
    const combinedWrap = createEl('span', 'roster-stat-item');
    combinedWrap.append('Combined ');
    const combinedVal = createEl(
      'strong',
      'roster-stat-pnl',
      formatSignedUsd(stats.combinedRealizedPnlUsd),
    );
    combinedVal.dataset.tone = pnlTone(stats.combinedRealizedPnlUsd);
    combinedWrap.appendChild(combinedVal);
    const sep2 = createEl('span', 'roster-stat-sep', '·');
    sep2.setAttribute('aria-hidden', 'true');
    const splitSpan = createEl(
      'span',
      'roster-stat-item',
      `${stats.humanTraders} humans / ${stats.botTraders} bots`,
    );
    this.rosterStatsEl.append(liveSpan, sep1, combinedWrap, sep2, splitSpan);

    let filtered = this.rosterHumansOnly ? npcs.filter((npc) => !npc.isAutomated) : [...npcs];
    if (this.rosterQuery.length > 0) {
      const q = this.rosterQuery;
      filtered = filtered.filter(
        (npc) =>
          npc.wallet.toLowerCase().includes(q) ||
          npc.displayName.toLowerCase().includes(q) ||
          npc.tokenSymbol.toLowerCase().includes(q) ||
          npc.tokenName.toLowerCase().includes(q) ||
          npc.archetype.toLowerCase().includes(q),
      );
    }
    filtered.sort((a, b) => compareTraders(a, b, this.rosterSort));
    const visible = filtered.slice(0, MAX_ROSTER_TRADERS);

    this.rosterListEl.replaceChildren();
    if (visible.length === 0) {
      let msg: string;
      if (this.floorsData === null && !this.spotlight) {
        msg = 'Loading CoinGecko floor traders...';
      } else if (this.rosterHumansOnly && npcs.length > 0) {
        msg = 'No human traders found here. Disable "Humans only" to view bots.';
      } else if (this.spotlight) {
        msg =
          this.viewMode === 'tower'
            ? `No traders found for ${formatTokenTicker(this.spotlight.symbol)}.`
            : `No ${formatTokenTicker(this.spotlight.symbol)} traders on ${floor.code} ${floor.name}. Switch to Tower View or another floor.`;
      } else {
        msg = 'No traders discovered on this floor yet.';
      }
      this.rosterListEl.appendChild(createEl('div', 'roster-empty', msg));
      return;
    }

    const showFloorPill = this.viewMode === 'tower';
    const fragment = document.createDocumentFragment();
    visible.forEach((npc, index) => {
      fragment.appendChild(this.createRosterRow(npc, index + 1, showFloorPill));
    });
    this.rosterListEl.appendChild(fragment);
  }

  private createRosterRow(
    npc: NpcTrader,
    rank: number,
    showFloorPill: boolean,
  ): HTMLButtonElement {
    const row = createEl('button', 'roster-row');
    row.type = 'button';
    row.setAttribute('role', 'listitem');
    row.addEventListener('click', () => {
      this.callbacks.onSelectTrader(npc);
    });

    const top = createEl('div', 'roster-row-top');
    const left = createEl('div', 'roster-row-left');
    left.appendChild(createEl('span', 'roster-rank', `#${rank}`));
    if (showFloorPill) {
      const floor = FLOORS[npc.floorId];
      const floorPill = createEl('span', 'roster-floor-pill', floor.code);
      floorPill.style.backgroundColor = floor.softHex;
      floorPill.style.borderColor = floor.accentHex;
      left.appendChild(floorPill);
    }
    left.appendChild(createEl('span', 'roster-name', npc.displayName));
    if (npc.isSample) {
      left.appendChild(createEl('span', 'roster-demo-pill', 'DEMO'));
    }

    const pnlEl = createEl('span', 'roster-pnl', formatSignedUsd(npc.realizedPnlUsd));
    pnlEl.dataset.tone = pnlTone(npc.realizedPnlUsd);
    top.append(left, pnlEl);

    const badges = createEl('div', 'roster-row-badges');
    const archetypeEl = createEl('span', 'archetype-pill', npc.archetype);
    archetypeEl.dataset.archetype = archetypeSlug(npc.archetype);

    const tokenEl = createEl('span', 'roster-token-pill', formatTokenTicker(npc.tokenSymbol));
    const roiEl = createEl('span', 'roster-roi', `ROI ${formatRoiPct(npc.roiPct)}`);
    if (npc.roiPct !== null) {
      roiEl.dataset.tone = pnlTone(npc.roiPct);
    }
    badges.append(archetypeEl, tokenEl, roiEl);

    const meta = createEl('div', 'roster-row-meta');
    const volText = `Vol ${formatUsd(npc.totalBuyUsd)} / ${formatUsd(npc.totalSellUsd)}`;
    const priceText = `${formatPriceUsd(npc.avgBuyPriceUsd)} → ${formatPriceUsd(npc.avgSellPriceUsd)}`;
    const tradesText = `${npc.buys}B/${npc.sells}S`;
    meta.append(
      createEl('span', 'roster-meta-vol', volText),
      createEl('span', 'roster-meta-sep', '·'),
      createEl('span', 'roster-meta-price', priceText),
      createEl('span', 'roster-meta-sep', '·'),
      createEl('span', 'roster-meta-trades', tradesText),
    );

    row.append(top, badges, meta);
    return row;
  }
}
