import { describe, expect, it } from 'bun:test';
import { currentSessionCutoffSeconds, isIssuedBeforeCutoff } from '@bff/modules/auth/session-cutoff';

describe('session cutoff (T051 D v1.7)', () => {
  it('현재 시각을 초 단위로 절삭한다', () => {
    expect(currentSessionCutoffSeconds(1_700_000_000_999)).toBe(1_700_000_000);
    expect(currentSessionCutoffSeconds(1_700_000_000_000)).toBe(1_700_000_000);
  });

  it('cutoff가 없으면 항상 유효, iat < cutoff만 무효, 같은 초는 유효', () => {
    expect(isIssuedBeforeCutoff(100, null)).toBe(false);
    expect(isIssuedBeforeCutoff(99, 100)).toBe(true);
    expect(isIssuedBeforeCutoff(100, 100)).toBe(false);
    expect(isIssuedBeforeCutoff(101, 100)).toBe(false);
    // 배포 전 토큰(iat 없음)은 cutoff가 있으면 거부
    expect(isIssuedBeforeCutoff(undefined, 100)).toBe(true);
    expect(isIssuedBeforeCutoff(undefined, null)).toBe(false);
  });
});
