import { jest } from 'bun:test';

/** 대기 중인 promise 연쇄를 끝까지 흘려보낸다(가짜 타이머 테스트에서 시간을 움직인 뒤) */
export async function settle(): Promise<void> {
  for (let tick = 0; tick < 100; tick += 1) await Promise.resolve();
}

/**
 * 가짜 시간을 100ms씩 움직이며 그 사이 promise 연쇄를 흘려보낸다 — 실제 이벤트 루프처럼 타이머 콜백 사이에
 * 마이크로태스크가 돈다(한 번에 크게 움직이면 그 사이 끝났어야 할 PING 결과가 반영되지 않는다).
 */
export async function elapse(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 100) {
    jest.advanceTimersByTime(Math.min(100, left));
    await settle();
  }
}
