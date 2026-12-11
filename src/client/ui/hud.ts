import {
  canChatOnFloor,
  FLOOR_IDS,
  FLOORS,
  formatSignedUsd,
  MAX_CHAT_LENGTH,
  MAX_HANDLE_LENGTH,
  sanitizeText,
  type ChatMessage,
  type FloorId,
  type FloorsResponse,
  type WalletProfile,
} from '../../shared/domain.ts';

export type BannerTone = 'neutral' | 'positive' | 'warning';

export interface HudCallbacks {
  readonly onSubmitWallet: (rawWallet: string, handle: string) => void;
  readonly onSelectFloor: (floorId: FloorId) => void;
  readonly onSendChat: (text: string) => void;
  readonly onToggleSound: () => void;
  readonly onOpenShare: () => void;
}

export interface HudElements {
  readonly hudTop: HTMLElement;
  readonly floorBar: HTMLElement;
  readonly floorBanner: HTMLElement;
  readonly chatDock: HTMLElement;
}

interface FloorButtonRefs {
  readonly button: HTMLButtonElement;
  readonly countEl: HTMLElement;
  readonly yourBadgeEl: HTMLElement;
  readonly lockEl: HTMLElement;
}

const MAX_RENDERED_CHAT = 60;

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

function formatClock(timestampMs: number): string {
  const date = new Date(timestampMs);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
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

  private readonly floorBannerEl: HTMLElement;
  private readonly bannerBadgeEl: HTMLElement;
  private readonly bannerTextEl: HTMLElement;
  private bannerRevertTimer: number | null = null;

  private readonly chatDockEl: HTMLElement;
  private readonly chatFloorPillEl: HTMLElement;
  private readonly chatUnreadEl: HTMLElement;
  private readonly chatToggleBtn: HTMLButtonElement;
  private readonly chatLogEl: HTMLElement;
  private readonly chatFormEl: HTMLFormElement;
  private readonly chatInput: HTMLInputElement;
  private readonly chatSendBtn: HTMLButtonElement;
  private readonly chatLockNoteEl: HTMLElement;

  private selfProfile: WalletProfile | null = null;
  private viewingFloor: FloorId = 2;
  private earnedFloor: FloorId | null = null;
  private chatCollapsed = false;
  private unreadCount = 0;
  private renderedChatCount = 0;

  constructor(elements: HudElements, callbacks: HudCallbacks) {
    this.callbacks = callbacks;
    this.floorBannerEl = elements.floorBanner;
    this.chatDockEl = elements.chatDock;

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
      onlineWrap.title = 'Traders currently on this floor';
      const onlineDot = createEl('span', 'floor-online-dot');
      onlineDot.setAttribute('aria-hidden', 'true');
      const countEl = createEl('span', 'floor-online-count', '0');
      onlineWrap.append(onlineDot, countEl);

      const yourBadgeEl = createEl('span', 'floor-your-badge', 'YOUR FLOOR');
      yourBadgeEl.hidden = true;

      const lockEl = createEl('span', 'floor-lock-badge', 'VIEW');
      lockEl.title = 'Spectator view only until your realized PnL unlocks this floor';
      lockEl.hidden = true;

      btn.append(dot, code, name, range, onlineWrap, yourBadgeEl, lockEl);
      btn.addEventListener('click', () => this.callbacks.onSelectFloor(floorId));

      elements.floorBar.appendChild(btn);
      this.floorButtons.set(floorId, {
        button: btn,
        countEl,
        yourBadgeEl,
        lockEl,
      });
    }

    elements.floorBanner.replaceChildren();
    this.bannerBadgeEl = createEl('span', 'floor-banner-badge', 'F2 · LOBBY');
    this.bannerTextEl = createEl('span', 'floor-banner-text', FLOORS[2].tagline);
    elements.floorBanner.append(this.bannerBadgeEl, this.bannerTextEl);

    elements.chatDock.replaceChildren();

    const chatHead = createEl('div', 'chat-head');
    const chatHeadLeft = createEl('div', 'chat-head-left');
    chatHeadLeft.appendChild(createEl('span', 'chat-title', 'Floor Chat'));
    this.chatFloorPillEl = createEl('span', 'chat-floor-pill', 'F2');
    this.chatUnreadEl = createEl('span', 'chat-unread-badge', '0');
    this.chatUnreadEl.hidden = true;
    chatHeadLeft.append(this.chatFloorPillEl, this.chatUnreadEl);

    this.chatToggleBtn = createEl('button', 'chat-toggle-btn', '−');
    this.chatToggleBtn.type = 'button';
    this.chatToggleBtn.title = 'Collapse or expand floor chat';
    this.chatToggleBtn.setAttribute('aria-expanded', 'true');
    this.chatToggleBtn.addEventListener('click', () => {
      this.setChatCollapsed(!this.chatCollapsed);
    });
    chatHead.append(chatHeadLeft, this.chatToggleBtn);

    const chatBody = createEl('div', 'chat-body');
    this.chatLogEl = createEl('div', 'chat-log');
    this.chatLogEl.setAttribute('role', 'log');
    this.chatLogEl.setAttribute('aria-live', 'polite');

    this.chatLockNoteEl = createEl('div', 'chat-lock-note');
    this.chatLockNoteEl.hidden = true;

    this.chatFormEl = createEl('form', 'chat-form');
    this.chatInput = createEl('input', 'chat-input');
    this.chatInput.type = 'text';
    this.chatInput.maxLength = MAX_CHAT_LENGTH;
    this.chatInput.placeholder = 'Say something to the floor...';
    this.chatInput.autocomplete = 'off';
    this.chatInput.setAttribute('aria-label', 'Chat message');
    this.chatInput.addEventListener('keydown', stopKeyPropagation);

    this.chatSendBtn = createEl('button', 'chat-send-btn', 'Send');
    this.chatSendBtn.type = 'submit';

    this.chatFormEl.addEventListener('submit', (event) => {
      event.preventDefault();
      if (this.chatInput.disabled) {
        return;
      }
      const cleaned = sanitizeText(this.chatInput.value, MAX_CHAT_LENGTH);
      if (!cleaned) {
        return;
      }
      this.chatInput.value = '';
      this.callbacks.onSendChat(cleaned);
    });

    this.chatFormEl.append(this.chatInput, this.chatSendBtn);
    chatBody.append(this.chatLogEl, this.chatLockNoteEl, this.chatFormEl);
    elements.chatDock.append(chatHead, chatBody);

    this.renderEmptyChat();
    this.setViewingFloor(2, null);
    this.setSoundEnabled(true);
    this.setConnectionStatus('connecting');
  }

  setFloorsData(data: FloorsResponse): void {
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
      this.syncFloorBarAndChatLock();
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
    this.selfChipPnlEl.dataset.tone =
      profile.realizedPnlUsd > 0
        ? 'positive'
        : profile.realizedPnlUsd < 0
          ? 'danger'
          : 'neutral';
    this.shareBtn.disabled = false;

    this.syncFloorBarAndChatLock();
  }

  setViewingFloor(floorId: FloorId, earnedFloor: FloorId | null): void {
    this.viewingFloor = floorId;
    this.earnedFloor = earnedFloor;

    document.documentElement.dataset.floor = String(floorId);
    this.chatFloorPillEl.textContent = FLOORS[floorId].code;

    this.syncFloorBarAndChatLock();
    this.renderDefaultFloorBanner();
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

  setChatHistory(messages: readonly ChatMessage[]): void {
    this.chatLogEl.replaceChildren();
    this.renderedChatCount = 0;
    this.unreadCount = 0;
    this.updateUnreadBadge();

    if (messages.length === 0) {
      this.renderEmptyChat();
      return;
    }

    const slice = messages.slice(-MAX_RENDERED_CHAT);
    const fragment = document.createDocumentFragment();
    for (const msg of slice) {
      fragment.appendChild(this.createChatRow(msg));
      this.renderedChatCount += 1;
    }
    this.chatLogEl.appendChild(fragment);
    this.chatLogEl.scrollTop = this.chatLogEl.scrollHeight;
  }

  appendChatMessage(message: ChatMessage): void {
    if (this.renderedChatCount === 0) {
      this.chatLogEl.replaceChildren();
    }

    this.chatLogEl.appendChild(this.createChatRow(message));
    this.renderedChatCount += 1;

    while (this.chatLogEl.childElementCount > MAX_RENDERED_CHAT) {
      this.chatLogEl.firstElementChild?.remove();
      this.renderedChatCount = this.chatLogEl.childElementCount;
    }

    this.chatLogEl.scrollTop = this.chatLogEl.scrollHeight;

    if (this.chatCollapsed) {
      this.unreadCount += 1;
      this.updateUnreadBadge();
    }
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
    } else if (canChatOnFloor(this.earnedFloor, this.viewingFloor)) {
      const isEarned = this.earnedFloor === this.viewingFloor;
      this.floorBannerEl.dataset.tone = isEarned ? 'positive' : 'neutral';
      this.bannerTextEl.textContent = isEarned
        ? `Your earned floor (${floor.rangeLabel}) · ${floor.tagline}`
        : `Visiting ${floor.code} (${floor.rangeLabel}) · Chat & movement unlocked`;
    } else {
      this.floorBannerEl.dataset.tone = 'warning';
      this.bannerTextEl.textContent = `Spectator mode · Earn ${floor.rangeLabel} realized PnL to chat on ${floor.code}`;
    }
  }

  private syncFloorBarAndChatLock(): void {
    for (const floorId of FLOOR_IDS) {
      const refs = this.floorButtons.get(floorId);
      if (!refs) {
        continue;
      }
      const isViewing = floorId === this.viewingFloor;
      const isEarned = this.earnedFloor !== null && floorId === this.earnedFloor;
      const isLocked =
        this.earnedFloor !== null && !canChatOnFloor(this.earnedFloor, floorId);

      refs.button.classList.toggle('is-active', isViewing);
      refs.button.classList.toggle('is-earned', isEarned);
      refs.button.setAttribute('aria-current', isViewing ? 'page' : 'false');
      refs.yourBadgeEl.hidden = !isEarned;
      refs.lockEl.hidden = !isLocked;
    }

    const viewingSpec = FLOORS[this.viewingFloor];
    if (this.earnedFloor === null) {
      this.chatInput.disabled = true;
      this.chatSendBtn.disabled = true;
      this.chatInput.placeholder = 'Connect a Solana wallet to chat';
      this.chatLockNoteEl.textContent = 'Paste a Solana wallet above to spawn and chat.';
      this.chatLockNoteEl.dataset.tone = 'neutral';
      this.chatLockNoteEl.hidden = false;
    } else if (!canChatOnFloor(this.earnedFloor, this.viewingFloor)) {
      this.chatInput.disabled = true;
      this.chatSendBtn.disabled = true;
      this.chatInput.placeholder = `Locked on ${viewingSpec.code}`;
      this.chatLockNoteEl.textContent = `Spectating ${viewingSpec.code} (${viewingSpec.rangeLabel}) · Earn this floor to chat`;
      this.chatLockNoteEl.dataset.tone = 'warning';
      this.chatLockNoteEl.hidden = false;
    } else {
      this.chatInput.disabled = false;
      this.chatSendBtn.disabled = false;
      this.chatInput.placeholder = `Message ${viewingSpec.code} ${viewingSpec.name}...`;
      this.chatLockNoteEl.hidden = true;
    }
  }

  private setChatCollapsed(collapsed: boolean): void {
    this.chatCollapsed = collapsed;
    this.chatDockEl.classList.toggle('is-collapsed', collapsed);
    this.chatToggleBtn.textContent = collapsed ? '+' : '−';
    this.chatToggleBtn.setAttribute('aria-expanded', String(!collapsed));
    if (!collapsed) {
      this.unreadCount = 0;
      this.updateUnreadBadge();
      this.chatLogEl.scrollTop = this.chatLogEl.scrollHeight;
    }
  }

  private updateUnreadBadge(): void {
    if (this.unreadCount > 0 && this.chatCollapsed) {
      this.chatUnreadEl.textContent = String(this.unreadCount);
      this.chatUnreadEl.hidden = false;
    } else {
      this.chatUnreadEl.hidden = true;
    }
  }

  private renderEmptyChat(): void {
    this.chatLogEl.replaceChildren(
      createEl('div', 'chat-empty', 'Quiet on this floor. Say hello!'),
    );
    this.renderedChatCount = 0;
  }

  private createChatRow(msg: ChatMessage): HTMLElement {
    const row = createEl('div', 'chat-msg');
    const meta = createEl('span', 'chat-msg-meta');

    const timeEl = createEl('span', 'chat-msg-time', formatClock(msg.sentAt));
    const badgeEl = createEl('span', 'chat-msg-floor', FLOORS[msg.earnedFloor].code);
    badgeEl.style.backgroundColor = FLOORS[msg.earnedFloor].softHex;
    badgeEl.style.borderColor = FLOORS[msg.earnedFloor].accentHex;

    const handleEl = createEl('span', 'chat-msg-handle', msg.handle);
    meta.append(timeEl, badgeEl, handleEl);

    const textEl = createEl('span', 'chat-msg-text', msg.text);
    row.append(meta, textEl);
    return row;
  }
}
