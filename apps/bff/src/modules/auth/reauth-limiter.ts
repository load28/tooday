/**
 * 비밀번호 재확인(비밀번호 변경·계정 삭제) 시도 한도 — T051 D: 사용자당 5회/15분.
 *
 * 포트 모양은 A 단위의 `RateLimiter.hit(key, limit, windowMs)`와 같다. A가 통합되면
 * 조립 계층에서 A의 Redis/메모리 리미터를 그대로 주입하고 아래 메모리 구현은 지운다
 * (다중 인스턴스에서 한도를 공유하려면 A의 Redis 어댑터가 필요하다).
 */
export interface ReauthRateLimiter {
  hit(key: string, limit: number, windowMs: number): Promise<{ allowed: boolean; retryAfterMs: number }>;
}

export const REAUTH_LIMIT = 5;
export const REAUTH_WINDOW_MS = 15 * 60 * 1000;

/** 사용자 키 — 비밀번호 변경과 계정 삭제가 한 버킷을 공유해 재확인 경로 전체로 대입 시도를 막는다 */
export function reauthKey(userId: string): string {
  return `reauth:${userId}`;
}

/** 고정 윈도 메모리 리미터(인스턴스 로컬) — 테스트·단일 인스턴스용 */
export function createMemoryReauthLimiter(now: () => number = Date.now): ReauthRateLimiter {
  const windows = new Map<string, { count: number; resetAt: number }>();
  return {
    async hit(key, limit, windowMs) {
      const current = now();
      let window = windows.get(key);
      if (!window || window.resetAt <= current) {
        window = { count: 0, resetAt: current + windowMs };
        windows.set(key, window);
      }
      window.count += 1;
      if (window.count > limit) return { allowed: false, retryAfterMs: window.resetAt - current };
      return { allowed: true, retryAfterMs: 0 };
    },
  };
}
