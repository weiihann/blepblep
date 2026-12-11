import { describe, expect, test } from 'bun:test';
import {
  classifyTraderArchetype,
  clientWsMessageSchema,
  computeRoiPct,
  critterStyleForWallet,
  floorForRealizedPnl,
  formatPriceUsd,
  formatRoiPct,
  formatSignedUsd,
  parseFloorId,
  parseSolanaAddress,
  sanitizeText,
  shortAddress,
} from '../src/shared/domain.ts';

describe('floor classification and trader archetypes', () => {
  test('maps realized PnL across all 5 floor boundaries', () => {
    expect(floorForRealizedPnl(-50_000)).toBe(1);
    expect(floorForRealizedPnl(-0.01)).toBe(1);
    expect(floorForRealizedPnl(Number.NaN)).toBe(1);
    expect(floorForRealizedPnl(0)).toBe(2);
    expect(floorForRealizedPnl(999.99)).toBe(2);
    expect(floorForRealizedPnl(1_000)).toBe(3);
    expect(floorForRealizedPnl(9_999.99)).toBe(3);
    expect(floorForRealizedPnl(10_000)).toBe(4);
    expect(floorForRealizedPnl(99_999.99)).toBe(4);
    expect(floorForRealizedPnl(100_000)).toBe(5);
    expect(floorForRealizedPnl(2_500_000)).toBe(5);
  });

  test('classifies trader archetypes and ROI accurately', () => {
    expect(computeRoiPct(15_000, 10_000)).toBe(150);
    expect(computeRoiPct(500, 0)).toBeNull();
    expect(
      classifyTraderArchetype({
        realizedPnlUsd: 20_000,
        buys: 600,
        sells: 600,
        totalBuyUsd: 50_000,
        isAutomated: true,
        roiPct: 40,
      }),
    ).toBe('Auto Bot');
    expect(
      classifyTraderArchetype({
        realizedPnlUsd: 18_000,
        buys: 3,
        sells: 4,
        totalBuyUsd: 8_000,
        isAutomated: false,
        roiPct: 225,
      }),
    ).toBe('Sniper');
    expect(
      classifyTraderArchetype({
        realizedPnlUsd: 250_000,
        buys: 10,
        sells: 12,
        totalBuyUsd: 400_000,
        isAutomated: false,
        roiPct: 62.5,
      }),
    ).toBe('Whale');
  });
});

describe('Solana address and wire boundary parsing', () => {
  test('accepts valid base58 Solana addresses and rejects malformed strings', () => {
    const valid = parseSolanaAddress('  EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm  ');
    expect(valid as string | null).toBe('EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm');
    expect(parseSolanaAddress('0x1234567890abcdef1234567890abcdef12345678')).toBeNull();
    expect(parseSolanaAddress('short')).toBeNull();
    expect(parseSolanaAddress('EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjO')).toBeNull();
  });

  test('parses valid floor ids only', () => {
    expect(parseFloorId(1)).toBe(1);
    expect(parseFloorId('5')).toBe(5);
    expect(parseFloorId(0)).toBeNull();
    expect(parseFloorId(6)).toBeNull();
    expect(parseFloorId('penthouse')).toBeNull();
  });

  test('accepts hop action and rejects removed chat and nod messages', () => {
    expect(
      clientWsMessageSchema.safeParse({
        type: 'join',
        wallet: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
        viewingFloor: 3,
      }).success,
    ).toBe(true);

    expect(
      clientWsMessageSchema.safeParse({
        type: 'action',
        action: 'hop',
      }).success,
    ).toBe(true);

    expect(
      clientWsMessageSchema.safeParse({
        type: 'action',
        action: 'nod',
      }).success,
    ).toBe(false);

    expect(
      clientWsMessageSchema.safeParse({
        type: 'chat',
        text: 'hello',
      }).success,
    ).toBe(false);
  });
});

describe('critter mapping and formatting', () => {
  test('produces deterministic critter traits and mood from wallet and profit', () => {
    const a = critterStyleForWallet('EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', 150_000, 5);
    const b = critterStyleForWallet('EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', 150_000, 5);
    expect(a).toEqual(b);
    expect(a.mood).toBe('celebrate');

    const red = critterStyleForWallet('EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', -1_200, 1);
    expect(red.mood).toBe('worried');
  });

  test('formats signed USD, token prices, ROI, and sanitized handles', () => {
    expect(formatSignedUsd(1_450_000)).toBe('+$1.45M');
    expect(formatSignedUsd(-4_250)).toBe('-$4.3K');
    expect(formatSignedUsd(0)).toBe('$0.00');
    expect(formatPriceUsd(0.00421)).toBe('$0.004210');
    expect(formatPriceUsd(null)).toBe('-');
    expect(formatRoiPct(1_450)).toBe('+14.5x');
    expect(formatRoiPct(84)).toBe('+84%');
    expect(shortAddress('EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm')).toBe('EKpQ...zcjm');
    expect(sanitizeText('  gm\n\twhales\x00!  ', 10)).toBe('gm whales!');
  });
});
