import {
  FLOORS,
  formatSignedUsd,
  shortAddress,
  type CritterMood,
  type CritterSpecies,
  type FloorId,
  type WalletProfile,
} from '../../shared/domain.ts';

const CARD_W = 600;
const CARD_H = 340;
const EXPORT_SCALE = 2;
const INK = '#1F2B46';
const INK_SOFT = '#354566';
const INK_MUTED = '#63759B';
const PAPER = '#FAFBFD';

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

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawCritterEmblem(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  species: CritterSpecies,
  accentColor: string,
  mood: CritterMood,
  floorId: FloorId,
): void {
  ctx.save();
  ctx.translate(cx, cy);

  ctx.beginPath();
  ctx.arc(0, 2, 46, 0, Math.PI * 2);
  ctx.fillStyle = FLOORS[floorId].softHex;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = INK;
  ctx.stroke();

  ctx.fillStyle = accentColor;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.4;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (species === 'bunny') {
    for (const dir of [-1, 1] as const) {
      ctx.beginPath();
      ctx.ellipse(dir * 12, -26, 7, 17, dir * 0.14, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(dir * 12, -25, 3.2, 10, dir * 0.14, 0, Math.PI * 2);
      ctx.fillStyle = '#FADFD9';
      ctx.fill();
      ctx.fillStyle = accentColor;
    }
  } else if (species === 'cat' || species === 'shiba' || species === 'red-panda') {
    for (const dir of [-1, 1] as const) {
      ctx.beginPath();
      ctx.moveTo(dir * 22, -10);
      ctx.lineTo(dir * 26, -30);
      ctx.lineTo(dir * 6, -22);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  } else if (species === 'bear') {
    for (const dir of [-1, 1] as const) {
      ctx.beginPath();
      ctx.arc(dir * 20, -21, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  } else if (species === 'hedgehog') {
    ctx.beginPath();
    for (let i = 0; i < 9; i += 1) {
      const a = Math.PI + (i / 8) * Math.PI;
      const r = i % 2 === 0 ? 34 : 26;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r - 2;
      if (i === 0) {
        ctx.moveTo(px, py);
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (species === 'finch') {
    ctx.beginPath();
    ctx.moveTo(-4, -24);
    ctx.quadraticCurveTo(0, -37, 8, -28);
    ctx.quadraticCurveTo(5, -23, 3, -22);
    ctx.fill();
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.ellipse(0, 2, 27, 24, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFDF9';
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.ellipse(0, -8, 22, 12, 0, Math.PI, Math.PI * 2);
  ctx.fillStyle = accentColor;
  ctx.globalAlpha = 0.25;
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.fillStyle = '#F3A89C';
  ctx.beginPath();
  ctx.ellipse(-14, 7, 4.5, 2.8, 0, 0, Math.PI * 2);
  ctx.ellipse(14, 7, 4.5, 2.8, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  ctx.lineWidth = 2.2;
  if (mood === 'celebrate' || mood === 'happy') {
    for (const dir of [-1, 1] as const) {
      ctx.beginPath();
      ctx.arc(dir * 9, 1, 4, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
    }
  } else if (mood === 'sleepy') {
    for (const dir of [-1, 1] as const) {
      ctx.beginPath();
      ctx.moveTo(dir * 13, 2);
      ctx.lineTo(dir * 5, 2);
      ctx.stroke();
    }
  } else {
    for (const dir of [-1, 1] as const) {
      ctx.beginPath();
      ctx.arc(dir * 9, 1, 2.9, 0, Math.PI * 2);
      ctx.fill();
    }
    if (mood === 'worried') {
      ctx.beginPath();
      ctx.moveTo(-13, -5);
      ctx.lineTo(-5, -3);
      ctx.moveTo(13, -5);
      ctx.lineTo(5, -3);
      ctx.stroke();
    } else if (mood === 'determined') {
      ctx.beginPath();
      ctx.moveTo(-13, -4);
      ctx.lineTo(-5, -2);
      ctx.moveTo(13, -4);
      ctx.lineTo(5, -2);
      ctx.stroke();
    }
  }

  if (species === 'finch') {
    ctx.fillStyle = '#EBC35B';
    ctx.beginPath();
    ctx.moveTo(-4, 5);
    ctx.lineTo(4, 5);
    ctx.lineTo(0, 11);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(0, 5, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = INK;
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(-5, 9);
    ctx.quadraticCurveTo(0, 13, 5, 9);
    ctx.stroke();

    if (mood !== 'worried') {
      ctx.beginPath();
      ctx.ellipse(0, 13, 3.2, 4, 0, 0, Math.PI);
      ctx.fillStyle = '#E88677';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
  }

  if (floorId === 5) {
    ctx.fillStyle = '#EBC35B';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-11, -24);
    ctx.lineTo(-14, -37);
    ctx.lineTo(-5, -30);
    ctx.lineTo(0, -40);
    ctx.lineTo(5, -30);
    ctx.lineTo(14, -37);
    ctx.lineTo(11, -24);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  ctx.restore();
}

function renderCardToCanvas(
  canvas: HTMLCanvasElement,
  profile: WalletProfile,
  handle: string,
): void {
  canvas.width = CARD_W * EXPORT_SCALE;
  canvas.height = CARD_H * EXPORT_SCALE;
  canvas.style.width = '100%';
  canvas.style.maxWidth = `${CARD_W}px`;
  canvas.style.aspectRatio = `${CARD_W} / ${CARD_H}`;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return;
  }

  const floor = FLOORS[profile.earnedFloor];
  ctx.save();
  ctx.scale(EXPORT_SCALE, EXPORT_SCALE);

  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  const wash = ctx.createLinearGradient(0, 0, CARD_W, CARD_H);
  wash.addColorStop(0, floor.softHex);
  wash.addColorStop(0.55, '#F8FBFF');
  wash.addColorStop(1, '#FFFFFF');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  ctx.fillStyle = 'rgba(49, 77, 130, 0.08)';
  for (let x = 24; x < CARD_W - 16; x += 18) {
    for (let y = 24; y < CARD_H - 16; y += 18) {
      ctx.fillRect(x, y, 1.5, 1.5);
    }
  }

  roundRectPath(ctx, 10, 10, CARD_W - 20, CARD_H - 20, 16);
  ctx.fillStyle = 'rgba(250, 251, 253, 0.86)';
  ctx.fill();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = INK;
  ctx.stroke();

  roundRectPath(ctx, 16, 16, CARD_W - 32, CARD_H - 32, 12);
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(31, 43, 70, 0.22)';
  ctx.stroke();

  const badgeText = profile.source === 'live-coingecko' ? 'ONCHAIN VERIFIED' : 'SAMPLE TRADER';
  ctx.font = '600 11px "JetBrains Mono", monospace';
  const badgeWidth = Math.ceil(ctx.measureText(badgeText).width);
  const maxPillWidth = Math.max(160, CARD_W - 30 - badgeWidth - 14 - 28);

  const pillText = `${floor.code} · ${floor.name.toUpperCase()} (${floor.rangeLabel})`;
  ctx.font = '700 12px "Plus Jakarta Sans", system-ui, sans-serif';
  const pillWidth = Math.min(maxPillWidth, Math.ceil(ctx.measureText(pillText).width) + 28);

  roundRectPath(ctx, 28, 28, pillWidth, 28, 999);
  ctx.fillStyle = floor.accentHex;
  ctx.fill();
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = INK;
  ctx.stroke();

  ctx.fillStyle = '#FFFFFF';
  ctx.textBaseline = 'middle';
  ctx.fillText(pillText, 42, 42.5, pillWidth - 28);

  ctx.fillStyle = INK_MUTED;
  ctx.font = '600 11px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(badgeText, CARD_W - 30, 42.5);
  ctx.textAlign = 'left';

  drawCritterEmblem(
    ctx,
    92,
    134,
    profile.species,
    profile.accentColor,
    profile.mood,
    profile.earnedFloor,
  );

  const displayHandle = handle.trim() || profile.displayName;
  ctx.fillStyle = INK;
  ctx.font = '800 24px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(displayHandle.slice(0, 22), 160, 96);

  ctx.fillStyle = INK_MUTED;
  ctx.font = '600 12px "JetBrains Mono", monospace';
  ctx.fillText(
    `${shortAddress(profile.wallet)}  ·  ${profile.species.toUpperCase()}`,
    160,
    120,
  );

  ctx.fillStyle = INK_MUTED;
  ctx.font = '700 10px "JetBrains Mono", monospace';
  ctx.fillText('REALIZED PNL', 160, 146);

  const pnlText = formatSignedUsd(profile.realizedPnlUsd);
  ctx.fillStyle =
    profile.realizedPnlUsd > 0
      ? '#2E9672'
      : profile.realizedPnlUsd < 0
        ? '#CC4B5B'
        : INK;
  ctx.font = '800 34px "JetBrains Mono", monospace';
  ctx.fillText(pnlText, 160, 174);

  const statsX = 414;
  roundRectPath(ctx, statsX, 82, 156, 104, 12);
  ctx.fillStyle = floor.softHex;
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = 'rgba(31, 43, 70, 0.25)';
  ctx.stroke();

  ctx.fillStyle = INK_MUTED;
  ctx.font = '700 10px "JetBrains Mono", monospace';
  ctx.fillText('UNREALIZED PNL', statsX + 14, 102);
  ctx.fillStyle = INK;
  ctx.font = '700 16px "JetBrains Mono", monospace';
  ctx.fillText(formatSignedUsd(profile.unrealizedPnlUsd), statsX + 14, 122);

  ctx.fillStyle = INK_MUTED;
  ctx.font = '700 10px "JetBrains Mono", monospace';
  ctx.fillText('TOKENS TRADED', statsX + 14, 148);
  ctx.fillStyle = INK;
  ctx.font = '700 16px "JetBrains Mono", monospace';
  ctx.fillText(String(profile.totalTokensTraded), statsX + 14, 168);

  roundRectPath(ctx, 28, 206, CARD_W - 56, 74, 12);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = INK;
  ctx.stroke();

  ctx.fillStyle = floor.accentHex;
  ctx.font = '700 10px "JetBrains Mono", monospace';
  ctx.fillText('TOP COINGECKO LONG-TAIL WINNER', 44, 226);

  if (profile.topToken) {
    const token = profile.topToken;
    const cleanSymbol = token.symbol.replace(/[^\x20-\x7E]/g, '').trim() || token.symbol;
    const cleanName = token.name.replace(/[^\x20-\x7E]/g, '').trim();
    ctx.fillStyle = INK;
    ctx.font = '800 18px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(cleanSymbol, 44, 254);

    if (cleanName.length > 0 && cleanName.toLowerCase() !== cleanSymbol.replace(/^\$/, '').toLowerCase()) {
      const symWidth = ctx.measureText(cleanSymbol).width;
      ctx.fillStyle = INK_SOFT;
      ctx.font = '500 13px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.fillText(cleanName.slice(0, 24), 44 + symWidth + 10, 255);
    }

    ctx.textAlign = 'right';
    ctx.fillStyle = token.realizedPnlUsd >= 0 ? '#2E9672' : '#CC4B5B';
    ctx.font = '700 18px "JetBrains Mono", monospace';
    ctx.fillText(formatSignedUsd(token.realizedPnlUsd), CARD_W - 44, 244);

    ctx.fillStyle = INK_MUTED;
    ctx.font = '600 11px "JetBrains Mono", monospace';
    ctx.fillText(`${token.buys} buys · ${token.sells} sells`, CARD_W - 44, 264);
    ctx.textAlign = 'left';
  } else {
    ctx.fillStyle = INK_SOFT;
    ctx.font = '600 13px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText('Warming up on the tower — make your first winning swap!', 44, 254);
  }

  ctx.save();
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(28, 294);
  ctx.lineTo(CARD_W - 28, 294);
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(31, 43, 70, 0.28)';
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = INK;
  ctx.font = '800 12px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText('blepblep · Solana Trader Tower', 30, 312);

  ctx.textAlign = 'right';
  ctx.fillStyle = INK_MUTED;
  ctx.font = '600 10.5px "JetBrains Mono", monospace';
  ctx.fillText('Powered by CoinGecko Onchain API', CARD_W - 30, 312);
  ctx.textAlign = 'left';

  ctx.restore();
}

function buildShareCopy(profile: WalletProfile, handle: string): string {
  const floor = FLOORS[profile.earnedFloor];
  const name = handle.trim() || profile.displayName;
  const pnl = formatSignedUsd(profile.realizedPnlUsd);
  const topLine = profile.topToken
    ? ` Top trade: $${profile.topToken.symbol} (${formatSignedUsd(profile.topToken.realizedPnlUsd)}).`
    : '';
  return `${name} (${shortAddress(profile.wallet)}) unlocked ${floor.code} ${floor.name} on blepblep with ${pnl} realized PnL.${topLine} #blepblep #Solana`;
}

export class ShareCardModal {
  private readonly modalEl: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly downloadBtn: HTMLButtonElement;
  private readonly copyBtn: HTMLButtonElement;
  private currentProfile: WalletProfile | null = null;
  private currentHandle = '';
  private openState = false;
  private copyTimer: number | null = null;

  constructor(modalEl: HTMLElement) {
    this.modalEl = modalEl;
    this.modalEl.replaceChildren();

    const dialog = createEl('div', 'share-dialog');

    const head = createEl('div', 'share-dialog-head');
    const titleWrap = createEl('div', 'share-dialog-title-wrap');
    titleWrap.append(
      createEl('span', 'share-dialog-eyebrow', 'SOLANA TRADER RANK CARD'),
      createEl('h2', 'share-dialog-title', 'Share your floor pass'),
    );

    const closeBtn = createEl('button', 'ticket-close', 'ESC ×');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close share card modal');
    closeBtn.addEventListener('click', () => this.close());
    head.append(titleWrap, closeBtn);

    const preview = createEl('div', 'share-preview-wrap');
    this.canvas = createEl('canvas', 'share-canvas');
    this.canvas.setAttribute('aria-label', 'Generated Solana trader rank card preview');
    preview.appendChild(this.canvas);

    const actions = createEl('div', 'share-actions');
    this.downloadBtn = createEl('button', 'share-btn share-btn-primary', 'Download PNG');
    this.downloadBtn.type = 'button';
    this.downloadBtn.addEventListener('click', () => this.handleDownload());

    this.copyBtn = createEl('button', 'share-btn share-btn-secondary', 'Copy Share Text');
    this.copyBtn.type = 'button';
    this.copyBtn.addEventListener('click', () => this.handleCopyText());

    actions.append(this.downloadBtn, this.copyBtn);
    dialog.append(head, preview, actions);
    this.modalEl.appendChild(dialog);

    this.modalEl.addEventListener('click', (event) => {
      if (event.target === this.modalEl) {
        this.close();
      }
    });

    window.addEventListener('keydown', (event: KeyboardEvent) => {
      if (event.key === 'Escape' && this.openState) {
        this.close();
      }
    });
  }

  open(profile: WalletProfile, handle: string): void {
    this.currentProfile = profile;
    this.currentHandle = handle;
    this.openState = true;
    this.modalEl.hidden = false;
    this.copyBtn.textContent = 'Copy Share Text';
    this.copyBtn.classList.remove('is-copied');

    renderCardToCanvas(this.canvas, profile, handle);
  }

  close(): void {
    if (!this.openState) {
      return;
    }
    this.openState = false;
    this.modalEl.hidden = true;
  }

  private handleDownload(): void {
    if (!this.currentProfile) {
      return;
    }
    const url = this.canvas.toDataURL('image/png');
    const link = document.createElement('a');
    link.href = url;
    link.download = `blepblep-F${this.currentProfile.earnedFloor}-${this.currentProfile.wallet.slice(0, 6)}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  private handleCopyText(): void {
    if (!this.currentProfile) {
      return;
    }
    const text = buildShareCopy(this.currentProfile, this.currentHandle);
    const markCopied = (): void => {
      this.copyBtn.textContent = 'Copied Share Text!';
      this.copyBtn.classList.add('is-copied');
      if (this.copyTimer !== null) {
        window.clearTimeout(this.copyTimer);
      }
      this.copyTimer = window.setTimeout(() => {
        this.copyBtn.textContent = 'Copy Share Text';
        this.copyBtn.classList.remove('is-copied');
        this.copyTimer = null;
      }, 1800);
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(markCopied, () => {
      });
    }
  }
}
