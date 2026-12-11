import {
  FLOORS,
  formatPriceUsd,
  formatSignedUsd,
  formatUsd,
  shortAddress,
  type FloorId,
  type SolanaAddress,
  type TokenHighlight,
  type TraderArchetype,
  type WalletBalanceRow,
  type WalletDetail,
  type WalletSwapRow,
} from '../../shared/domain.ts';

export interface WalletDrawerCallbacks {
  readonly onClose?: () => void;
  readonly onJumpToWallet?: (wallet: SolanaAddress) => void;
}

type ValueTone = 'neutral' | 'positive' | 'warning' | 'danger' | 'accent';
type DrawerTab = 'profile' | 'duel';

interface SharedTokenPair {
  readonly yours: TokenHighlight;
  readonly theirs: TokenHighlight;
}

function safeHttpsUrl(raw: string, fallback: string): string {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
  }
  return fallback;
}

function pnlTone(value: number): ValueTone {
  if (value > 0) {
    return 'positive';
  }
  if (value < 0) {
    return 'danger';
  }
  return 'neutral';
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

function tokenKey(stat: TokenHighlight): string {
  const addr = stat.address.trim();
  return addr.length > 0 ? addr : stat.symbol.trim().toUpperCase();
}

function computeDuelShares(
  selfVal: number,
  theirVal: number,
  allowNegative: boolean,
): { readonly selfPct: number; readonly theirPct: number } {
  if (!Number.isFinite(selfVal) || !Number.isFinite(theirVal)) {
    return { selfPct: 50, theirPct: 50 };
  }
  if (selfVal === theirVal) {
    return { selfPct: 50, theirPct: 50 };
  }
  if (allowNegative) {
    if (selfVal >= 0 && theirVal < 0) {
      return { selfPct: 86, theirPct: 14 };
    }
    if (selfVal < 0 && theirVal >= 0) {
      return { selfPct: 14, theirPct: 86 };
    }
    if (selfVal < 0 && theirVal < 0) {
      const absSelf = Math.abs(selfVal);
      const absTheir = Math.abs(theirVal);
      const rawSelf = (absTheir / (absSelf + absTheir)) * 100;
      const selfPct = Math.max(8, Math.min(92, rawSelf));
      return { selfPct, theirPct: 100 - selfPct };
    }
  }
  const a = Math.max(0, selfVal);
  const b = Math.max(0, theirVal);
  const total = a + b;
  if (total <= 0) {
    return { selfPct: 50, theirPct: 50 };
  }
  const rawSelf = (a / total) * 100;
  const selfPct =
    a === 0 ? 0 : b === 0 ? 100 : Math.max(8, Math.min(92, rawSelf));
  return { selfPct, theirPct: 100 - selfPct };
}

function buildTokenSubline(stat: TokenHighlight): string {
  const parts: string[] = [
    `Avg Buy ${formatPriceUsd(stat.avgBuyPriceUsd)} · Avg Sell ${formatPriceUsd(stat.avgSellPriceUsd)}`,
  ];
  if (stat.unrealizedPnlUsd !== null && Number.isFinite(stat.unrealizedPnlUsd)) {
    parts.push(`Unrl ${formatSignedUsd(stat.unrealizedPnlUsd)}`);
  }
  if (
    stat.totalBuyUsd !== null &&
    stat.totalSellUsd !== null &&
    Number.isFinite(stat.totalBuyUsd) &&
    Number.isFinite(stat.totalSellUsd)
  ) {
    parts.push(`Vol ${formatUsd(stat.totalBuyUsd)} / ${formatUsd(stat.totalSellUsd)}`);
  } else if (stat.totalBuyUsd !== null && Number.isFinite(stat.totalBuyUsd)) {
    parts.push(`Buy ${formatUsd(stat.totalBuyUsd)}`);
  } else if (stat.totalSellUsd !== null && Number.isFinite(stat.totalSellUsd)) {
    parts.push(`Sell ${formatUsd(stat.totalSellUsd)}`);
  }
  return parts.join(' · ');
}

function formatTokenQty(value: number): string {
  if (!Number.isFinite(value) || value === 0) {
    return '0';
  }
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) {
    return `${(value / 1_000_000_000).toFixed(2)}B`;
  }
  if (abs >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(2)}M`;
  }
  if (abs >= 1_000) {
    return `${(value / 1_000).toFixed(1)}K`;
  }
  if (abs >= 1) {
    return value.toFixed(2);
  }
  return value.toPrecision(3);
}

function formatPct(value: number): string {
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(1)}%`;
}

function formatRelativeTime(isoOrEpoch: string): string {
  const parsed = Date.parse(isoOrEpoch);
  if (!Number.isFinite(parsed)) {
    return isoOrEpoch;
  }
  const diffSec = Math.max(0, Math.floor((Date.now() - parsed) / 1000));
  if (diffSec < 60) {
    return `${diffSec}s ago`;
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return `${diffMin}m ago`;
  }
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) {
    return `${diffHr}h ago`;
  }
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) {
    return `${diffDay}d ago`;
  }
  const diffMo = Math.floor(diffDay / 30);
  return `${diffMo}mo ago`;
}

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

function createCopyButton(wallet: SolanaAddress): HTMLButtonElement {
  const btn = createEl('button', 'drawer-chip-btn', 'Copy');
  btn.type = 'button';
  btn.title = `Copy ${wallet}`;
  let resetTimer: number | null = null;

  btn.addEventListener('click', () => {
    const applyCopied = (): void => {
      btn.textContent = 'Copied!';
      btn.classList.add('is-copied');
      if (resetTimer !== null) {
        window.clearTimeout(resetTimer);
      }
      resetTimer = window.setTimeout(() => {
        btn.textContent = 'Copy';
        btn.classList.remove('is-copied');
        resetTimer = null;
      }, 1500);
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(wallet).then(applyCopied, () => {
      });
    }
  });

  return btn;
}

function createSolscanLink(url: string, label = 'Solscan ↗'): HTMLAnchorElement {
  const link = createEl('a', 'drawer-chip-link', label);
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function createMetricCell(
  label: string,
  value: string,
  tone: ValueTone = 'neutral',
  sub?: string,
): HTMLElement {
  const cell = createEl('div', 'ticket-cell');
  cell.appendChild(createEl('span', 'ticket-cell-label', label));
  const valueEl = createEl('span', 'ticket-cell-value', value);
  valueEl.dataset.tone = tone;
  cell.appendChild(valueEl);
  if (sub) {
    cell.appendChild(createEl('span', 'ticket-cell-sub', sub));
  }
  return cell;
}

function createTokenHighlightCard(
  eyebrow: string,
  token: TokenHighlight,
  tone: 'positive' | 'danger',
): HTMLElement {
  const card = createEl('div', 'drawer-token-card');
  card.dataset.tone = tone;

  const top = createEl('div', 'drawer-token-card-top');
  top.appendChild(createEl('span', 'drawer-token-card-eyebrow', eyebrow));
  const pnlEl = createEl(
    'span',
    'drawer-token-card-pnl',
    formatSignedUsd(token.realizedPnlUsd),
  );
  pnlEl.dataset.tone = pnlTone(token.realizedPnlUsd);
  top.appendChild(pnlEl);

  const symRow = createEl('div', 'drawer-token-card-main');
  symRow.appendChild(createEl('strong', 'drawer-token-symbol', token.symbol));
  symRow.appendChild(createEl('span', 'drawer-token-name', token.name));

  const trades = createEl(
    'div',
    'drawer-token-trades',
    `${token.buys} buys · ${token.sells} sells`,
  );

  card.append(top, symRow, trades);
  return card;
}

export class WalletDrawerController {
  private readonly drawerEl: HTMLElement;
  private readonly scrimEl: HTMLElement;
  private readonly callbacks: WalletDrawerCallbacks;
  private openState = false;
  private readonly onKeyDownBound: (event: KeyboardEvent) => void;

  constructor(
    drawerEl: HTMLElement,
    scrimEl: HTMLElement,
    callbacks: WalletDrawerCallbacks = {},
  ) {
    this.drawerEl = drawerEl;
    this.scrimEl = scrimEl;
    this.callbacks = callbacks;

    this.scrimEl.addEventListener('click', () => {
      if (this.openState) {
        this.close();
      }
    });

    this.onKeyDownBound = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && this.openState) {
        this.close();
      }
    };
    window.addEventListener('keydown', this.onKeyDownBound);
  }

  openLoading(
    title: string,
    wallet: SolanaAddress,
    floorId: FloorId,
    subtitle: string,
  ): void {
    const floor = FLOORS[floorId];
    this.showContainer();
    this.drawerEl.replaceChildren();

    const head = this.buildHeader({
      eyebrow: `${floor.code} · ${floor.name}`,
      sourceLabel: 'Loading...',
      title,
      badgeText: `${floor.code} ${floor.name}`,
      badgeColor: floor.accentHex,
      badgeSoft: floor.softHex,
      subtitle,
      wallet,
      explorerUrl: `https://solscan.io/account/${encodeURIComponent(wallet)}`,
      isSelf: true,
    });

    const perf = this.buildPerf();
    const scroll = createEl('div', 'ticket-scroll');

    const loadingNote = createEl(
      'div',
      'drawer-loading-card',
      'Fetching Solana holdings, realized PnL, and recent DEX swaps from CoinGecko Onchain...',
    );

    const skeletonGrid = createEl('div', 'ticket-grid');
    for (let i = 0; i < 6; i += 1) {
      const cell = createEl('div', 'ticket-cell drawer-skeleton');
      cell.appendChild(createEl('span', 'drawer-skeleton-line is-short'));
      cell.appendChild(createEl('span', 'drawer-skeleton-line is-long'));
      skeletonGrid.appendChild(cell);
    }

    scroll.append(loadingNote, skeletonGrid);
    this.drawerEl.append(head, perf, scroll, this.buildFooter(wallet, floorId));
  }

  renderDetail(
    detail: WalletDetail,
    isSelf: boolean,
    selfDetail?: WalletDetail | null,
  ): void {
    const { profile } = detail;
    const floor = FLOORS[profile.earnedFloor];
    this.showContainer();
    this.drawerEl.replaceChildren();

    const explorerUrl = safeHttpsUrl(
      profile.explorerUrl,
      `https://solscan.io/account/${encodeURIComponent(profile.wallet)}`,
    );

    const head = this.buildHeader({
      eyebrow: `${floor.code} · ${floor.name} (${floor.rangeLabel})`,
      sourceLabel: profile.isSample ? 'Demo Placeholder' : 'CoinGecko Live',
      isSample: profile.isSample,
      title: profile.displayName,
      badgeText: `${floor.code} · ${floor.name}`,
      badgeColor: floor.accentHex,
      badgeSoft: floor.softHex,
      archetype: profile.archetype,
      subtitle: floor.tagline,
      wallet: profile.wallet,
      explorerUrl,
      isSelf,
    });

    const perf = this.buildPerf();
    const scroll = createEl('div', 'ticket-scroll');

    const canCompare = Boolean(selfDetail) && !isSelf && !profile.isSample;
    const profilePane = this.buildProfilePane(detail, isSelf, !selfDetail && !isSelf);

    if (canCompare && selfDetail) {
      const duelPane = this.buildDuelPane(selfDetail, detail);
      duelPane.hidden = true;

      const tabsBar = createEl('div', 'drawer-tabs');
      tabsBar.setAttribute('role', 'tablist');
      tabsBar.setAttribute('aria-label', 'Wallet inspector views');

      const profileTab = createEl('button', 'drawer-tab is-active', 'Trader Profile');
      profileTab.type = 'button';
      profileTab.setAttribute('role', 'tab');
      profileTab.setAttribute('aria-selected', 'true');

      const duelTab = createEl('button', 'drawer-tab');
      duelTab.type = 'button';
      duelTab.setAttribute('role', 'tab');
      duelTab.setAttribute('aria-selected', 'false');
      duelTab.append(
        createEl('span', undefined, 'Compare vs Me'),
        createEl('span', 'duel-vs-badge', 'VS'),
      );

      const activateTab = (tab: DrawerTab): void => {
        const isProfile = tab === 'profile';
        profileTab.classList.toggle('is-active', isProfile);
        profileTab.setAttribute('aria-selected', String(isProfile));
        duelTab.classList.toggle('is-active', !isProfile);
        duelTab.setAttribute('aria-selected', String(!isProfile));
        profilePane.hidden = !isProfile;
        duelPane.hidden = isProfile;
        scroll.scrollTop = 0;
      };

      profileTab.addEventListener('click', () => activateTab('profile'));
      duelTab.addEventListener('click', () => activateTab('duel'));
      tabsBar.append(profileTab, duelTab);

      scroll.append(profilePane, duelPane);
      this.drawerEl.append(
        head,
        perf,
        tabsBar,
        scroll,
        this.buildFooter(profile.wallet, profile.earnedFloor),
      );
      return;
    }

    scroll.appendChild(profilePane);
    this.drawerEl.append(head, perf, scroll, this.buildFooter(profile.wallet, profile.earnedFloor));
  }

  renderError(wallet: SolanaAddress, message: string): void {
    this.showContainer();
    this.drawerEl.replaceChildren();

    const head = this.buildHeader({
      eyebrow: 'Wallet Inspector',
      sourceLabel: 'Error',
      title: shortAddress(wallet),
      badgeText: 'Unavailable',
      badgeColor: '#E06B78',
      badgeSoft: '#FDE8EB',
      subtitle: 'Could not load onchain wallet telemetry.',
      wallet,
      explorerUrl: `https://solscan.io/account/${encodeURIComponent(wallet)}`,
      isSelf: true,
    });

    const perf = this.buildPerf();
    const scroll = createEl('div', 'ticket-scroll');

    const errorNote = createEl('p', 'ticket-note drawer-error-note', message);
    scroll.appendChild(errorNote);

    this.drawerEl.append(head, perf, scroll, this.buildFooter(wallet, 1));
  }

  close(): void {
    if (!this.openState) {
      return;
    }
    this.openState = false;
    this.drawerEl.classList.remove('is-open');
    this.drawerEl.hidden = true;
    this.scrimEl.hidden = true;
    this.callbacks.onClose?.();
  }

  isOpen(): boolean {
    return this.openState;
  }

  private showContainer(): void {
    this.openState = true;
    this.scrimEl.hidden = false;
    this.drawerEl.hidden = false;
    window.requestAnimationFrame(() => {
      if (this.openState) {
        this.drawerEl.classList.add('is-open');
      }
    });
  }

  private buildProfilePane(
    detail: WalletDetail,
    isSelf: boolean,
    showCompareUnlockHint: boolean,
  ): HTMLElement {
    const { profile } = detail;
    const pane = createEl('div', 'drawer-pane');

    if (profile.isSample) {
      const demoNotice = createEl(
        'div',
        'drawer-demo-notice',
        'Demo placeholder. CoinGecko top_traders returns profitable wallets only, so unfilled Basement or Lobby slots use demo critters with no fabricated holdings or swaps. Paste any real Solana wallet above for live CoinGecko data.',
      );
      pane.appendChild(demoNotice);
    }

    if (showCompareUnlockHint && !profile.isSample) {
      const unlockNote = createEl(
        'div',
        'duel-unlock-note',
        'Paste your own Solana wallet in the top bar to unlock Head-to-Head Compare vs Me.',
      );
      pane.appendChild(unlockNote);
    }

    const summarySection = createEl('section', 'ticket-section');
    const summaryHead = createEl('div', 'ticket-section-head');
    summaryHead.append(
      createEl('span', undefined, 'Trader PnL & Portfolio'),
      createEl('span', 'drawer-section-meta', `${profile.species} · ${profile.mood}`),
    );

    const winRateValue =
      profile.winRatePct !== null && Number.isFinite(profile.winRatePct)
        ? `${profile.winRatePct.toFixed(0)}%`
        : 'N/A';
    const winRateTone: ValueTone =
      profile.winRatePct === null || !Number.isFinite(profile.winRatePct)
        ? 'neutral'
        : profile.winRatePct >= 50
          ? 'positive'
          : 'danger';
    const totalSwaps = profile.totalBuys + profile.totalSells;

    const summaryGrid = createEl('div', 'ticket-grid');
    summaryGrid.append(
      createMetricCell(
        'Realized PnL',
        formatSignedUsd(profile.realizedPnlUsd),
        pnlTone(profile.realizedPnlUsd),
      ),
      createMetricCell(
        'Unrealized PnL',
        formatSignedUsd(profile.unrealizedPnlUsd),
        pnlTone(profile.unrealizedPnlUsd),
      ),
      createMetricCell(
        'Total Balance',
        formatUsd(detail.totalBalanceUsd),
        'accent',
        `${detail.totalHoldings} token${detail.totalHoldings === 1 ? '' : 's'}`,
      ),
      createMetricCell('Win Rate', winRateValue, winRateTone, 'Profitable tokens'),
      createMetricCell(
        'Tokens Traded',
        String(profile.totalTokensTraded),
        'neutral',
        isSelf ? 'Your wallet' : 'Inspected trader',
      ),
      createMetricCell(
        'Trade Activity',
        `${profile.totalBuys}B / ${profile.totalSells}S`,
        'neutral',
        `${totalSwaps} total swap${totalSwaps === 1 ? '' : 's'}`,
      ),
    );
    summarySection.append(summaryHead, summaryGrid);
    pane.appendChild(summarySection);

    if (profile.topToken || profile.worstToken || detail.tokenStats.length > 0) {
      const tokenSection = createEl('section', 'ticket-section');
      const tokenHead = createEl('div', 'ticket-section-head');
      tokenHead.append(
        createEl('span', undefined, 'Long-Tail Token Highlights'),
        createEl('span', 'drawer-section-meta', 'CoinGecko Onchain'),
      );
      tokenSection.appendChild(tokenHead);

      if (profile.topToken || profile.worstToken) {
        const pairGrid = createEl('div', 'drawer-token-pair');
        if (profile.topToken) {
          pairGrid.appendChild(
            createTokenHighlightCard('Top Winner', profile.topToken, 'positive'),
          );
        }
        if (
          profile.worstToken &&
          (!profile.topToken || profile.worstToken.address !== profile.topToken.address)
        ) {
          pairGrid.appendChild(
            createTokenHighlightCard('Biggest Loss', profile.worstToken, 'danger'),
          );
        }
        tokenSection.appendChild(pairGrid);
      }

      if (detail.tokenStats.length > 0) {
        const statsList = createEl('ul', 'ticket-list');
        for (const stat of detail.tokenStats.slice(0, 12)) {
          const li = createEl('li', 'ticket-list-item drawer-token-stat-item');
          const topRow = createEl('div', 'drawer-token-stat-top');
          const main = createEl('div', 'drawer-list-left');
          main.appendChild(createEl('strong', 'drawer-row-sym', stat.symbol));
          main.appendChild(
            createEl('span', 'drawer-row-sub', `${stat.buys}B / ${stat.sells}S`),
          );

          const tag = createEl(
            'span',
            'ticket-list-tag',
            formatSignedUsd(stat.realizedPnlUsd),
          );
          tag.dataset.tone = pnlTone(stat.realizedPnlUsd);

          topRow.append(main, tag);
          const subline = createEl('div', 'drawer-token-subline', buildTokenSubline(stat));

          li.append(topRow, subline);
          statsList.appendChild(li);
        }
        tokenSection.appendChild(statsList);
      }

      pane.appendChild(tokenSection);
    }

    const holdingsSection = createEl('section', 'ticket-section');
    const holdingsHead = createEl('div', 'ticket-section-head');
    holdingsHead.append(
      createEl('span', undefined, 'Top Token Holdings'),
      createEl('span', 'drawer-section-meta', `${detail.balances.length} shown`),
    );
    holdingsSection.appendChild(holdingsHead);

    if (detail.balances.length === 0) {
      holdingsSection.appendChild(
        createEl('p', 'ticket-note', 'No priced SPL token balances detected for this wallet.'),
      );
    } else {
      const sortedBalances = [...detail.balances]
        .sort((a, b) => b.valueUsd - a.valueUsd)
        .slice(0, 8);
      const denominator = Math.max(
        detail.totalBalanceUsd,
        sortedBalances[0]?.valueUsd ?? 1,
        1,
      );

      const holdingsWrap = createEl('div', 'drawer-holdings-list');
      for (const row of sortedBalances) {
        holdingsWrap.appendChild(this.buildHoldingRow(row, denominator));
      }
      holdingsSection.appendChild(holdingsWrap);
    }
    pane.appendChild(holdingsSection);

    const swapsSection = createEl('section', 'ticket-section');
    const swapsHead = createEl('div', 'ticket-section-head');
    swapsHead.append(
      createEl('span', undefined, 'Recent DEX Swaps'),
      createEl('span', 'drawer-section-meta', `${detail.recentSwaps.length} swaps`),
    );
    swapsSection.appendChild(swapsHead);

    if (detail.recentSwaps.length === 0) {
      swapsSection.appendChild(
        createEl('p', 'ticket-note', 'No recent DEX swaps indexed for this wallet.'),
      );
    } else {
      const swapsList = createEl('ul', 'ticket-list');
      for (const swap of detail.recentSwaps.slice(0, 8)) {
        swapsList.appendChild(this.buildSwapRow(swap));
      }
      swapsSection.appendChild(swapsList);
    }
    pane.appendChild(swapsSection);

    return pane;
  }

  private buildDuelPane(selfDetail: WalletDetail, theirDetail: WalletDetail): HTMLElement {
    const pane = createEl('div', 'drawer-pane drawer-duel-pane');

    const versusSection = createEl('section', 'ticket-section');
    const versusGrid = createEl('div', 'duel-versus-grid');

    versusGrid.append(
      this.buildDuelCard('YOU', selfDetail, 'self'),
      createEl('div', 'duel-vs-medallion', 'VS'),
      this.buildDuelCard('THEM', theirDetail, 'them'),
    );

    const pnlDiff = theirDetail.profile.realizedPnlUsd - selfDetail.profile.realizedPnlUsd;
    let gapText: string;
    let gapTone: ValueTone;
    if (pnlDiff > 0) {
      gapText = `${formatSignedUsd(pnlDiff)} ahead of you`;
      gapTone = 'warning';
    } else if (pnlDiff < 0) {
      gapText = `You lead by ${formatSignedUsd(Math.abs(pnlDiff))}`;
      gapTone = 'positive';
    } else {
      gapText = 'Dead even on realized PnL';
      gapTone = 'neutral';
    }
    const gapCallout = createEl('div', 'duel-gap-callout', gapText);
    gapCallout.dataset.tone = gapTone;

    versusSection.append(versusGrid, gapCallout);
    pane.appendChild(versusSection);

    const barsSection = createEl('section', 'ticket-section');
    const barsHead = createEl('div', 'ticket-section-head');
    barsHead.append(
      createEl('span', undefined, 'Head-to-Head Metrics'),
      createEl('span', 'drawer-section-meta', 'You vs Them'),
    );
    barsSection.appendChild(barsHead);

    const selfSwaps = selfDetail.profile.totalBuys + selfDetail.profile.totalSells;
    const theirSwaps = theirDetail.profile.totalBuys + theirDetail.profile.totalSells;
    const selfWin =
      selfDetail.profile.winRatePct !== null && Number.isFinite(selfDetail.profile.winRatePct)
        ? selfDetail.profile.winRatePct
        : null;
    const theirWin =
      theirDetail.profile.winRatePct !== null && Number.isFinite(theirDetail.profile.winRatePct)
        ? theirDetail.profile.winRatePct
        : null;

    barsSection.append(
      this.buildDuelBarRow({
        label: 'Realized PnL',
        selfLabel: formatSignedUsd(selfDetail.profile.realizedPnlUsd),
        theirLabel: formatSignedUsd(theirDetail.profile.realizedPnlUsd),
        selfVal: selfDetail.profile.realizedPnlUsd,
        theirVal: theirDetail.profile.realizedPnlUsd,
        allowNegative: true,
      }),
      this.buildDuelBarRow({
        label: 'Win Rate',
        selfLabel: selfWin !== null ? `${selfWin.toFixed(0)}%` : 'N/A',
        theirLabel: theirWin !== null ? `${theirWin.toFixed(0)}%` : 'N/A',
        selfVal: selfWin ?? 0,
        theirVal: theirWin ?? 0,
        allowNegative: false,
      }),
      this.buildDuelBarRow({
        label: 'Total Balance',
        selfLabel: formatUsd(selfDetail.totalBalanceUsd),
        theirLabel: formatUsd(theirDetail.totalBalanceUsd),
        selfVal: selfDetail.totalBalanceUsd,
        theirVal: theirDetail.totalBalanceUsd,
        allowNegative: false,
      }),
      this.buildDuelBarRow({
        label: 'Total Swaps',
        selfLabel: String(selfSwaps),
        theirLabel: String(theirSwaps),
        selfVal: selfSwaps,
        theirVal: theirSwaps,
        allowNegative: false,
      }),
      this.buildDuelArchetypeRow(selfDetail.profile.archetype, theirDetail.profile.archetype),
    );
    pane.appendChild(barsSection);

    const selfTokenMap = new Map<string, TokenHighlight>();
    for (const stat of selfDetail.tokenStats) {
      selfTokenMap.set(tokenKey(stat), stat);
    }

    const sharedPairs: SharedTokenPair[] = [];
    const missedTokens: TokenHighlight[] = [];

    for (const theirStat of theirDetail.tokenStats) {
      const match = selfTokenMap.get(tokenKey(theirStat));
      if (match) {
        sharedPairs.push({ yours: match, theirs: theirStat });
      } else {
        missedTokens.push(theirStat);
      }
    }

    sharedPairs.sort(
      (a, b) =>
        Math.abs(b.yours.realizedPnlUsd) +
        Math.abs(b.theirs.realizedPnlUsd) -
        (Math.abs(a.yours.realizedPnlUsd) + Math.abs(a.theirs.realizedPnlUsd)),
    );

    const sharedSection = createEl('section', 'ticket-section');
    const sharedHead = createEl('div', 'ticket-section-head');
    sharedHead.append(
      createEl('span', undefined, 'Shared Long-Tail Tokens'),
      createEl('span', 'drawer-section-meta', `${sharedPairs.length} overlap`),
    );
    sharedSection.appendChild(sharedHead);

    if (sharedPairs.length === 0) {
      sharedSection.appendChild(
        createEl(
          'p',
          'ticket-note',
          'No overlapping long-tail tokens found between your wallet and theirs.',
        ),
      );
    } else {
      const sharedList = createEl('div', 'duel-list');
      for (const pair of sharedPairs.slice(0, 8)) {
        sharedList.appendChild(this.buildSharedTokenRow(pair));
      }
      sharedSection.appendChild(sharedList);
    }
    pane.appendChild(sharedSection);

    const topMissed = missedTokens
      .filter((stat) => stat.realizedPnlUsd > 0)
      .sort((a, b) => b.realizedPnlUsd - a.realizedPnlUsd)
      .slice(0, 4);

    const missedSection = createEl('section', 'ticket-section');
    const missedHead = createEl('div', 'ticket-section-head');
    missedHead.append(
      createEl('span', undefined, 'Top Plays They Hit That You Missed'),
      createEl('span', 'drawer-section-meta', `${topMissed.length} shown`),
    );
    missedSection.appendChild(missedHead);

    if (topMissed.length === 0) {
      missedSection.appendChild(
        createEl(
          'p',
          'ticket-note',
          'No profitable tokens found outside the ones you already traded.',
        ),
      );
    } else {
      const missedList = createEl('div', 'duel-list');
      for (const stat of topMissed) {
        missedList.appendChild(this.buildMissedTokenRow(stat));
      }
      missedSection.appendChild(missedList);
    }
    pane.appendChild(missedSection);

    return pane;
  }

  private buildDuelCard(
    eyebrow: 'YOU' | 'THEM',
    detail: WalletDetail,
    side: 'self' | 'them',
  ): HTMLElement {
    const { profile } = detail;
    const floor = FLOORS[profile.earnedFloor];
    const card = createEl('div', `duel-card is-${side}`);

    card.appendChild(createEl('span', 'duel-card-eyebrow', eyebrow));
    card.appendChild(createEl('strong', 'duel-card-name', profile.displayName));

    const floorBadge = createEl('span', 'duel-card-floor', `${floor.code} · ${floor.name}`);
    floorBadge.style.backgroundColor = floor.softHex;
    floorBadge.style.borderColor = floor.accentHex;
    card.appendChild(floorBadge);

    const pnlEl = createEl('span', 'duel-card-pnl', formatSignedUsd(profile.realizedPnlUsd));
    pnlEl.dataset.tone = pnlTone(profile.realizedPnlUsd);
    card.appendChild(pnlEl);

    return card;
  }

  private buildDuelBarRow(params: {
    readonly label: string;
    readonly selfLabel: string;
    readonly theirLabel: string;
    readonly selfVal: number;
    readonly theirVal: number;
    readonly allowNegative: boolean;
  }): HTMLElement {
    const row = createEl('div', 'duel-bar-row');

    const head = createEl('div', 'duel-bar-head');
    const selfEl = createEl('span', 'duel-bar-val is-self', params.selfLabel);
    const labelEl = createEl('span', 'duel-bar-label', params.label);
    const theirEl = createEl('span', 'duel-bar-val is-them', params.theirLabel);

    if (params.selfVal > params.theirVal) {
      selfEl.classList.add('is-winner');
    } else if (params.theirVal > params.selfVal) {
      theirEl.classList.add('is-winner');
    }

    head.append(selfEl, labelEl, theirEl);

    const { selfPct, theirPct } = computeDuelShares(
      params.selfVal,
      params.theirVal,
      params.allowNegative,
    );
    const track = createEl('div', 'duel-bar-track');
    const selfFill = createEl('div', 'duel-bar-fill-self');
    selfFill.style.width = `${selfPct.toFixed(1)}%`;
    const theirFill = createEl('div', 'duel-bar-fill-them');
    theirFill.style.width = `${theirPct.toFixed(1)}%`;
    track.append(selfFill, theirFill);

    row.append(head, track);
    return row;
  }

  private buildDuelArchetypeRow(
    selfArchetype: TraderArchetype,
    theirArchetype: TraderArchetype,
  ): HTMLElement {
    const row = createEl('div', 'duel-bar-row duel-archetype-row');
    const selfPill = createEl('span', 'archetype-pill', selfArchetype);
    selfPill.dataset.archetype = archetypeSlug(selfArchetype);
    const labelEl = createEl('span', 'duel-bar-label', 'Archetype');
    const theirPill = createEl('span', 'archetype-pill', theirArchetype);
    theirPill.dataset.archetype = archetypeSlug(theirArchetype);

    row.append(selfPill, labelEl, theirPill);
    return row;
  }

  private buildSharedTokenRow(pair: SharedTokenPair): HTMLElement {
    const { yours, theirs } = pair;
    const row = createEl('div', 'duel-shared-row');

    const top = createEl('div', 'duel-shared-top');
    const symWrap = createEl('div', 'drawer-list-left');
    symWrap.appendChild(createEl('strong', 'drawer-row-sym', theirs.symbol || yours.symbol));
    if (theirs.name || yours.name) {
      symWrap.appendChild(createEl('span', 'drawer-row-sub', theirs.name || yours.name));
    }
    const diff = yours.realizedPnlUsd - theirs.realizedPnlUsd;
    const edgeText =
      diff > 0
        ? `You +${formatUsd(diff)}`
        : diff < 0
          ? `Them +${formatUsd(Math.abs(diff))}`
          : 'Even';
    const edgeTag = createEl('span', 'ticket-list-tag', edgeText);
    edgeTag.dataset.tone = diff > 0 ? 'positive' : diff < 0 ? 'danger' : 'neutral';
    top.append(symWrap, edgeTag);

    const grid = createEl('div', 'duel-shared-grid');

    const yourPnlCell = createEl('div', 'duel-shared-cell');
    yourPnlCell.appendChild(createEl('span', 'duel-shared-label', 'Your PnL'));
    const yourPnlVal = createEl(
      'strong',
      'duel-shared-val',
      formatSignedUsd(yours.realizedPnlUsd),
    );
    yourPnlVal.dataset.tone = pnlTone(yours.realizedPnlUsd);
    yourPnlCell.appendChild(yourPnlVal);

    const theirPnlCell = createEl('div', 'duel-shared-cell');
    theirPnlCell.appendChild(createEl('span', 'duel-shared-label', 'Their PnL'));
    const theirPnlVal = createEl(
      'strong',
      'duel-shared-val',
      formatSignedUsd(theirs.realizedPnlUsd),
    );
    theirPnlVal.dataset.tone = pnlTone(theirs.realizedPnlUsd);
    theirPnlCell.appendChild(theirPnlVal);

    const yourEntryCell = createEl('div', 'duel-shared-cell');
    yourEntryCell.append(
      createEl('span', 'duel-shared-label', 'Your Avg Entry'),
      createEl('strong', 'duel-shared-val', formatPriceUsd(yours.avgBuyPriceUsd)),
    );

    const theirEntryCell = createEl('div', 'duel-shared-cell');
    theirEntryCell.append(
      createEl('span', 'duel-shared-label', 'Their Avg Entry'),
      createEl('strong', 'duel-shared-val', formatPriceUsd(theirs.avgBuyPriceUsd)),
    );

    grid.append(yourPnlCell, theirPnlCell, yourEntryCell, theirEntryCell);
    row.append(top, grid);
    return row;
  }

  private buildMissedTokenRow(stat: TokenHighlight): HTMLElement {
    const row = createEl('div', 'duel-missed-row');

    const top = createEl('div', 'drawer-token-stat-top');
    const left = createEl('div', 'drawer-list-left');
    left.appendChild(createEl('strong', 'drawer-row-sym', stat.symbol));
    if (stat.name) {
      left.appendChild(createEl('span', 'drawer-row-sub', stat.name));
    }

    const pnlTag = createEl('span', 'ticket-list-tag', formatSignedUsd(stat.realizedPnlUsd));
    pnlTag.dataset.tone = pnlTone(stat.realizedPnlUsd);
    top.append(left, pnlTag);

    const sub = createEl(
      'div',
      'drawer-token-subline',
      `${stat.buys}B / ${stat.sells}S · Avg Buy ${formatPriceUsd(stat.avgBuyPriceUsd)} → Avg Sell ${formatPriceUsd(stat.avgSellPriceUsd)}`,
    );

    row.append(top, sub);
    return row;
  }

  private buildHeader(params: {
    readonly eyebrow: string;
    readonly sourceLabel: string;
    readonly isSample?: boolean;
    readonly title: string;
    readonly badgeText: string;
    readonly badgeColor: string;
    readonly badgeSoft: string;
    readonly archetype?: TraderArchetype;
    readonly subtitle: string;
    readonly wallet: SolanaAddress;
    readonly explorerUrl: string;
    readonly isSelf: boolean;
  }): HTMLElement {
    const head = createEl('div', 'ticket-stub-head');

    const top = createEl('div', 'ticket-stub-top');
    const leftMeta = createEl('div', 'drawer-eyebrow-group');
    const sourcePill = createEl('span', 'drawer-source-pill', params.sourceLabel);
    if (params.isSample) {
      sourcePill.dataset.sample = 'true';
    }
    leftMeta.append(
      createEl('span', 'ticket-eyebrow', params.eyebrow),
      sourcePill,
    );

    const closeBtn = createEl('button', 'ticket-close', 'ESC ×');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close wallet inspector');
    closeBtn.addEventListener('click', () => this.close());

    top.append(leftMeta, closeBtn);

    const titleRow = createEl('div', 'ticket-title-row');
    titleRow.appendChild(createEl('h2', 'ticket-title', params.title));
    const badgesWrap = createEl('div', 'ticket-badges');
    const badge = createEl('span', 'ticket-badge', params.badgeText);
    badge.style.backgroundColor = params.badgeSoft;
    badge.style.borderColor = params.badgeColor;
    badge.style.color = '#1F2B46';
    badgesWrap.appendChild(badge);
    if (params.archetype) {
      const archetypeEl = createEl('span', 'archetype-pill', params.archetype);
      archetypeEl.dataset.archetype = archetypeSlug(params.archetype);
      badgesWrap.appendChild(archetypeEl);
    }
    titleRow.appendChild(badgesWrap);

    const subtitle = createEl('p', 'ticket-subtitle', params.subtitle);

    const walletRow = createEl('div', 'drawer-wallet-bar');
    const addrCode = createEl('code', 'drawer-wallet-code', shortAddress(params.wallet));
    addrCode.title = params.wallet;

    const actions = createEl('div', 'drawer-wallet-actions');
    actions.append(createCopyButton(params.wallet));
    if (!params.isSample) {
      actions.append(createSolscanLink(params.explorerUrl));
    }
    walletRow.append(addrCode, actions);

    head.append(top, titleRow, subtitle, walletRow);

    if (!params.isSelf && this.callbacks.onJumpToWallet) {
      const jumpBtn = createEl(
        'button',
        'drawer-spawn-btn',
        'Spawn as this wallet',
      );
      jumpBtn.type = 'button';
      jumpBtn.addEventListener('click', () => {
        this.callbacks.onJumpToWallet?.(params.wallet);
      });
      head.appendChild(jumpBtn);
    }

    return head;
  }

  private buildPerf(): HTMLElement {
    const perf = createEl('div', 'ticket-perf');
    perf.setAttribute('aria-hidden', 'true');
    perf.appendChild(createEl('div', 'ticket-perf-line'));
    return perf;
  }

  private buildHoldingRow(row: WalletBalanceRow, denominator: number): HTMLElement {
    const block = createEl('div', 'bayer-block');

    const meta = createEl('div', 'bayer-meta');
    const left = createEl('div', 'drawer-holding-left');
    left.appendChild(createEl('span', 'bayer-label', row.symbol));
    left.appendChild(
      createEl('span', 'drawer-holding-qty', formatTokenQty(row.balance)),
    );

    const right = createEl('div', 'drawer-holding-right');
    if (row.h24ChangePct !== null && Number.isFinite(row.h24ChangePct)) {
      const pctBadge = createEl(
        'span',
        'drawer-pct-badge',
        formatPct(row.h24ChangePct),
      );
      pctBadge.dataset.tone =
        row.h24ChangePct > 0 ? 'positive' : row.h24ChangePct < 0 ? 'danger' : 'neutral';
      right.appendChild(pctBadge);
    }
    right.appendChild(createEl('span', 'bayer-value', formatUsd(row.valueUsd)));

    meta.append(left, right);

    const bar = createEl('div', 'bayer-bar');
    const fill = createEl('div', 'bayer-fill');
    const pct = Math.max(3, Math.min(100, (row.valueUsd / denominator) * 100));
    fill.style.width = `${pct.toFixed(1)}%`;
    fill.dataset.tone =
      row.h24ChangePct !== null && row.h24ChangePct < -3 ? 'danger' : 'accent';
    bar.appendChild(fill);

    block.append(meta, bar);
    return block;
  }

  private buildSwapRow(swap: WalletSwapRow): HTMLLIElement {
    const li = createEl('li', 'ticket-list-item drawer-swap-item');

    const left = createEl('div', 'drawer-list-left');
    const kindPill = createEl(
      'span',
      'drawer-swap-pill',
      swap.kind === 'buy' ? 'BUY' : 'SELL',
    );
    kindPill.dataset.kind = swap.kind;

    const dex = createEl('span', 'drawer-swap-dex', swap.poolDex || 'Solana DEX');
    left.append(kindPill, dex);

    const right = createEl('div', 'drawer-swap-right');
    right.appendChild(createEl('strong', 'drawer-swap-vol', formatUsd(swap.volumeUsd)));
    right.appendChild(
      createEl('span', 'drawer-swap-time', formatRelativeTime(swap.timestamp)),
    );

    if (swap.txHash) {
      const txUrl = `https://solscan.io/tx/${encodeURIComponent(swap.txHash)}`;
      const txLink = createEl('a', 'drawer-tx-link', '↗');
      txLink.href = txUrl;
      txLink.target = '_blank';
      txLink.rel = 'noopener noreferrer';
      txLink.title = `Inspect tx ${shortAddress(swap.txHash)} on Solscan`;
      right.appendChild(txLink);
    }

    li.append(left, right);
    return li;
  }

  private buildFooter(wallet: SolanaAddress, floorId: FloorId): HTMLElement {
    const foot = createEl('div', 'ticket-barcode-foot');
    const serial = createEl('div', 'ticket-barcode-serial');
    serial.append(
      createEl('span', undefined, `BLEPBLEP · ${FLOORS[floorId].code}`),
      createEl('span', undefined, shortAddress(wallet)),
    );
    foot.appendChild(serial);
    return foot;
  }
}
