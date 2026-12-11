import { describe, expect, test } from 'bun:test';
import {
  canChatOnFloor,
  clientWsMessageSchema,
  critterStyleForWallet,
  floorForRealizedPnl,
  formatSignedUsd,
  parseFloorId,
  parseSolanaAddress,
  sanitizeText,
  shortAddress,
} from '../src/shared/domain.ts';

describe('floor classification and gating', () => {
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

  test('gates chat to earned floor and below while allowing spectating above', () => {
    expect(canChatOnFloor(1, 1)).toBe(true);
    expect(canChatOnFloor(1, 2)).toBe(false);
    expect(canChatOnFloor(3, 1)).toBe(true);
    expect(canChatOnFloor(3, 3)).toBe(true);
    expect(canChatOnFloor(3, 4)).toBe(false);
    expect(canChatOnFloor(5, 5)).toBe(true);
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

  test('validates client websocket messages at boundary', () => {
    const joinOk = clientWsMessageSchema.safeParse({
      type: 'join',
      wallet: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
      viewingFloor: 3,
    });
    expect(joinOk.success).toBe(true);

    const badMove = clientWsMessageSchema.safeParse({
      type: 'move',
      x: 1.5,
      facing: 1,
    });
    expect(badMove.success).toBe(false);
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

  test('formats signed USD values and sanitizes chat text', () => {
    expect(formatSignedUsd(1_450_000)).toBe('+$1.45M');
    expect(formatSignedUsd(-4_250)).toBe('-$4.3K');
    expect(formatSignedUsd(0)).toBe('$0.00');
    expect(shortAddress('EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm')).toBe('EKpQ...zcjm');
    expect(sanitizeText('  gm\n\twhales\x00!  ', 10)).toBe('gm whales!');
  });
});
