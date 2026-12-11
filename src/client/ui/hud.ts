import {
  FLOOR_IDS,
  FLOORS,
  formatPriceUsd,
  formatRoiPct,
  formatSignedUsd,
  formatUsd,
  MAX_HANDLE_LENGTH,
  sanitizeText,
  type FloorId,
  type FloorsResponse,
  type FloorStats,
  type NpcTrader,
  type TraderArchetype,
  type WalletProfile,
} from '../../shared/domain.ts';

export type BannerTone = 'neutral' | 'positive' | 'warning';

export type RosterSortKey = 'pnl' | 'roi' | 'volume' | 'trades';

export interface HudCallbacks {
  readonly onSubmitWallet: (rawWallet: string, handle: string) => void;
  readonly onSelectFloor: (floorId: FloorId) => void;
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

  private readonly connDotEl: HTMLElement;
  private readonly connLabelEl: HTMLElement;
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

  private readonly floorButtons = new Map<FloorId, FloorButtonRefs>();
  private readonly floorSummaryCountEl: HTMLElement;
  private readonly floorSummaryPnlEl: HTMLElement;
  private readonly rosterToggleBtn: HTMLButtonElement;

  private readonly floorBannerEl: HTMLElement;
  private readonly bannerBadgeEl: HTMLElement;
  private readonly bannerTextEl: HTMLElement;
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
  private viewingFloor: FloorId = 2;
  private earnedFloor: FloorId | null = null;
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
    const brand = createEl('div', 'hud-brand');
    const brandMark = createEl('span', 'hud-brand-mark', '◈');
    brandMark.setAttribute('aria-hidden', 'true');
    brand.append(brandMark, createEl('span', undefined, 'BLEPBLEP'));

    const connPill = createEl('span', 'hud-conn-pill');
    connPill.dataset.status = 'connecting';
    this.connDotEl = createEl('span', 'hud-conn-dot');
    this.connLabelEl = createEl('span', 'hud-conn-label', 'SYNC');
    connPill.append(this.connDotEl, this.connLabelEl);
    brandGroup.append(brand, connPill);

    const centerWrap = createEl('div', 'hud-center');

    const walletForm = createEl('form', 'hud-wallet-form');
    walletForm.noValidate = true;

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
      const rawWallet = this.walletInput.value.trim();
      const cleanHandle = sanitizeText(this.handleInput.value, MAX_HANDLE_LENGTH);
      if (!rawWallet) {
        this.setWalletLoading(false, 'Paste a Solana wallet address or pick a preset.');
        this.walletInput.focus();
        return;
      }
      this.callbacks.onSubmitWallet(rawWallet, cleanHandle);
    });

    walletForm.append(this.handleInput, this.walletInput, this.submitBtn);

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

      const onlineWrap = createEl('span', 'floor-tab-online');
      onlineWrap.title = 'Online players on this floor';
      const onlineDot = createEl('span', 'floor-online-dot');
      onlineDot.setAttribute('aria-hidden', 'true');
      const countEl = createEl('span', 'floor-online-count', '0');
      onlineWrap.append(onlineDot, countEl);

      const yourBadgeEl = createEl('span', 'floor-your-badge', 'YOUR FLOOR');
      yourBadgeEl.hidden = true;

      btn.append(dot, code, name, range, onlineWrap, yourBadgeEl);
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

    elements.floorBanner.replaceChildren();
    this.bannerBadgeEl = createEl('span', 'floor-banner-badge', 'F2 · LOBBY');
    this.bannerTextEl = createEl('span', 'floor-banner-text', FLOORS[2].tagline);
    elements.floorBanner.append(this.bannerBadgeEl, this.bannerTextEl);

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
    this.setConnectionStatus('connecting');
  }

  setFloorsData(data: FloorsResponse): void {
    this.floorsData = data;
    this.setOnlineCounts(data.onlineCounts);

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
          this.walletInput.value = preset.wallet;
          const handle = sanitizeText(this.handleInput.value, MAX_HANDLE_LENGTH);
          this.callbacks.onSubmitWallet(preset.wallet, handle);
        });
        this.presetsWrap.appendChild(pill);
      }
    }

    this.syncFloorBar();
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

    if (document.activeElement !== this.walletInput) {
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

  setViewingFloor(floorId: FloorId, earnedFloor: FloorId | null): void {
    this.viewingFloor = floorId;
    this.earnedFloor = earnedFloor;

    document.documentElement.dataset.floor = String(floorId);

    this.syncFloorBar();
    this.renderDefaultFloorBanner();
    this.renderRoster();
  }

  setOnlineCounts(counts: Readonly<Record<FloorId, number>>): void {
    for (const floorId of FLOOR_IDS) {
      const refs = this.floorButtons.get(floorId);
      if (!refs) {
        continue;
      }
      const count = counts[floorId] ?? 0;
      refs.countEl.textContent = String(count);
      refs.button.dataset.hasOnline = count > 0 ? 'true' : 'false';
    }
  }

  setSoundEnabled(enabled: boolean): void {
    this.soundBtn.textContent = enabled ? 'SFX ON' : 'MUTED';
    this.soundBtn.classList.toggle('is-active', enabled);
    this.soundBtn.setAttribute('aria-pressed', String(enabled));
    this.soundBtn.title = enabled ? 'Mute audio cues' : 'Enable audio cues';
  }

  setConnectionStatus(status: 'connecting' | 'connected' | 'offline'): void {
    const pill = this.connDotEl.parentElement;
    if (pill) {
      pill.dataset.status = status;
    }
    if (status === 'connected') {
      this.connLabelEl.textContent = 'LIVE';
    } else if (status === 'connecting') {
      this.connLabelEl.textContent = 'SYNC';
    } else {
      this.connLabelEl.textContent = 'OFFLINE';
    }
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
    const floor = FLOORS[this.viewingFloor];
    this.floorBannerEl.dataset.tone = tone;
    this.bannerBadgeEl.textContent = `${floor.code} · ${floor.name}`;
    this.bannerTextEl.textContent = text;

    if (this.bannerRevertTimer !== null) {
      window.clearTimeout(this.bannerRevertTimer);
    }
    this.bannerRevertTimer = window.setTimeout(() => {
      this.bannerRevertTimer = null;
      this.renderDefaultFloorBanner();
    }, 5000);
  }

  private getCurrentFloorNpcs(): readonly NpcTrader[] {
    return this.floorsData?.npcsByFloor[this.viewingFloor] ?? [];
  }

  private getCurrentFloorStats(): FloorStats {
    const npcs = this.getCurrentFloorNpcs();
    return this.floorsData?.floorStats?.[this.viewingFloor] ?? deriveFloorStats(npcs);
  }

  private renderDefaultFloorBanner(): void {
    if (this.bannerRevertTimer !== null) {
      window.clearTimeout(this.bannerRevertTimer);
      this.bannerRevertTimer = null;
    }

    const floor = FLOORS[this.viewingFloor];
    this.bannerBadgeEl.textContent = `${floor.code} · ${floor.name}`;

    if (this.earnedFloor === null) {
      this.floorBannerEl.dataset.tone = 'neutral';
      this.bannerTextEl.textContent = `${floor.tagline} · Paste a Solana wallet to spawn in.`;
    } else if (this.earnedFloor === this.viewingFloor) {
      this.floorBannerEl.dataset.tone = 'positive';
      this.bannerTextEl.textContent = `Your earned floor (${floor.rangeLabel}) · ${floor.tagline}`;
    } else {
      this.floorBannerEl.dataset.tone = 'neutral';
      this.bannerTextEl.textContent = `Exploring ${floor.code} (${floor.rangeLabel}) · ${floor.tagline}`;
    }
  }

  private syncFloorBar(): void {
    for (const floorId of FLOOR_IDS) {
      const refs = this.floorButtons.get(floorId);
      if (!refs) {
        continue;
      }
      const isViewing = floorId === this.viewingFloor;
      const isEarned = this.earnedFloor !== null && floorId === this.earnedFloor;

      refs.button.classList.toggle('is-active', isViewing);
      refs.button.classList.toggle('is-earned', isEarned);
      refs.button.setAttribute('aria-current', isViewing ? 'page' : 'false');
      refs.yourBadgeEl.hidden = !isEarned;
    }

    const stats = this.getCurrentFloorStats();
    const total = Math.min(MAX_ROSTER_TRADERS, stats.totalTraders);
    this.floorSummaryCountEl.textContent = `${stats.totalTraders} trader${stats.totalTraders === 1 ? '' : 's'}`;
    this.floorSummaryPnlEl.textContent = formatSignedUsd(stats.combinedRealizedPnlUsd);
    this.floorSummaryPnlEl.dataset.tone = pnlTone(stats.combinedRealizedPnlUsd);
    this.rosterToggleBtn.textContent = `TRADER ROSTER (${total})`;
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
    const npcs = this.getCurrentFloorNpcs();
    const stats = this.getCurrentFloorStats();

    this.rosterFloorCodeEl.textContent = floor.code;
    this.rosterTitleEl.textContent = `${floor.name} Roster`;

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
      const msg =
        this.floorsData === null
          ? 'Loading CoinGecko floor traders...'
          : this.rosterHumansOnly && npcs.length > 0
            ? 'No human traders found on this floor. Disable "Humans only" to view bots.'
            : 'No traders discovered on this floor yet.';
      this.rosterListEl.appendChild(createEl('div', 'roster-empty', msg));
      return;
    }

    const fragment = document.createDocumentFragment();
    visible.forEach((npc, index) => {
      fragment.appendChild(this.createRosterRow(npc, index + 1));
    });
    this.rosterListEl.appendChild(fragment);
  }

  private createRosterRow(npc: NpcTrader, rank: number): HTMLButtonElement {
    const row = createEl('button', 'roster-row');
    row.type = 'button';
    row.setAttribute('role', 'listitem');
    row.addEventListener('click', () => {
      this.callbacks.onSelectTrader(npc);
    });

    const top = createEl('div', 'roster-row-top');
    const left = createEl('div', 'roster-row-left');
    left.appendChild(createEl('span', 'roster-rank', `#${rank}`));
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
