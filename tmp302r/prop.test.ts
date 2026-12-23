import { expect, it } from 'bun:test';
const S = '#bff/platform/bounded-semaphore', U = '#bff/platform/user-turns';
const { BoundedSemaphore } = await import(S); const { createUserTurns } = await import(U);
it('자리가 넘어간 바로 그 순간 끊겨도 자리를 돌려준다', async () => {
  const s = new BoundedSemaphore({ concurrency: 1, queueLimit: 4, maxWaitMs: 1000 });
  const gate = Promise.withResolvers<void>(); const left = new AbortController();
  const running = s.run(async () => { await gate.promise; });
  const granted = s.run(async () => 'ran', left.signal);
  gate.resolve();
  while (s.queuedCount > 0) await Promise.resolve();
  left.abort(new Error('떠남'));
  await running; await Promise.allSettled([granted]);
  expect(s.activeCount).toBe(0);
  expect(await granted.catch((e: Error) => e.message)).toBe('ran');
});
it('기다리던 하나가 떠나도 도는 것이 있으면 같은 줄에 선다', async () => {
  const t = createUserTurns({ concurrency: 1, maxWaitMs: 1000 });
  const gate = Promise.withResolvers<void>(); const left = new AbortController(); const started: string[] = [];
  const running = t.run('a', () => gate.promise);
  const gone = t.run('a', async () => { started.push('gone'); }, left.signal).catch(() => {});
  left.abort(); await gone;
  const next = t.run('a', async () => { started.push('next'); });
  await Bun.sleep(1);
  expect([started, t.userCount]).toEqual([[], 1]);
  gate.resolve(); await Promise.all([running, next]); expect(started).toEqual(['next']);
});
