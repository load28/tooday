/**
 * 키(사용자)별 동시 연결 수 상한 — 인스턴스 로컬 카운트.
 * tryAcquire가 성공하면 release 함수를 돌려준다. release는 여러 번 불려도 한 번만 반영된다
 * (abort·에러·정상 종료가 겹쳐도 카운트가 음수로 새거나 두 번 빠지지 않게).
 */
export class ConnectionLimiter {
  private readonly counts = new Map<string, number>();

  constructor(private readonly maxPerKey: number) {}

  tryAcquire(key: string): (() => void) | null {
    const current = this.counts.get(key) ?? 0;
    if (current >= this.maxPerKey) return null;
    this.counts.set(key, current + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = (this.counts.get(key) ?? 1) - 1;
      if (next <= 0) this.counts.delete(key);
      else this.counts.set(key, next);
    };
  }

  count(key: string): number {
    return this.counts.get(key) ?? 0;
  }
}
