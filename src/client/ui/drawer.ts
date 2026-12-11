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

  renderDetail(detail: WalletDetail, isSelf: boolean): void {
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

    if (profile.isSample) {
      const demoNotice = createEl(
        'div',
        'drawer-demo-notice',
        'Demo placeholder. CoinGecko top_traders returns profitable wallets only, so unfilled Basement or Lobby slots use demo critters with no fabricated holdings or swaps. Paste any real Solana wallet above for live CoinGecko data.',
      );
      scroll.appendChild(demoNotice);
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
    scroll.appendChild(summarySection);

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

      scroll.appendChild(tokenSection);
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
    scroll.appendChild(holdingsSection);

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
    scroll.appendChild(swapsSection);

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
