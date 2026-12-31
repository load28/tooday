import { describe, expect, it } from 'bun:test';
import { parseSyncMessage, type SyncMessage } from '#bff/platform/sync-message';

describe('parseSyncMessage', () => {
  it('형식이 맞는 change·revoked·seat-taken만 통과한다', () => {
    expect(parseSyncMessage(JSON.stringify({ v: 1, type: 'change', userId: 'u1', origin: 'i1' }))).toEqual({
      v: 1,
      type: 'change',
      userId: 'u1',
      origin: 'i1',
    });
    expect(parseSyncMessage(JSON.stringify({ v: 1, type: 'revoked', userId: 'u1', origin: 'i1' }))?.type).toBe('revoked');
    const seatTaken: SyncMessage = { v: 1, type: 'seat-taken', userId: 'u1', origin: 'i1', leaseId: 'l1' };
    expect(parseSyncMessage(JSON.stringify(seatTaken))).toEqual(seatTaken);
    for (const bad of [
      JSON.stringify({ ...seatTaken, leaseId: undefined }),
      JSON.stringify({ ...seatTaken, leaseId: '' }),
      'not-json',
      'null',
      JSON.stringify({ v: 2, type: 'change', userId: 'u1', origin: 'i1' }),
      JSON.stringify({ v: 1, type: 'flush', userId: 'u1', origin: 'i1' }),
      JSON.stringify({ v: 1, type: 'change', userId: '', origin: 'i1' }),
      JSON.stringify({ v: 1, type: 'change', userId: 7, origin: 'i1' }),
      JSON.stringify({ v: 1, type: 'change', userId: 'u1' }),
      JSON.stringify({ v: 1, type: 'change', userId: 'u'.repeat(600), origin: 'i1' }),
      JSON.stringify({ v: 1, type: 'change', userId: 'u'.repeat(65), origin: 'i1' }),
      JSON.stringify({ v: 1, type: 'change', userId: 'u1', origin: 'i1', extra: 'x'.repeat(512) }),
    ]) {
      expect(parseSyncMessage(bad)).toBeNull();
    }
  });
});
