import { appendFileSync } from 'node:fs';
import { hashKey, type Query, QueryClient, type QueryKey, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, it, vi } from 'vitest';
import { fullJitterDelayMs } from '@/shared/backoff';
import { RETRY_BACKOFF } from '@/entities/task/change-feed';

const log = (line: string) => appendFileSync('/tmp/race.txt', `${line}\n`);
interface Reading { queryHash: string; signal: AbortSignal; outdated: boolean }
type Kind = 'main' | '시안' | '개발안(1)' | '개발안(2)' | '개발안(1+2)';
function reads(client: QueryClient, rootKey: QueryKey, kind: Kind) {
  const readings = new Set<Reading>();
  const others = { queryKey: rootKey, predicate: ({ queryHash }: Query) => ![...readings].some((r) => r.queryHash === queryHash && !r.signal.aborted) };
  const rereadFailed = kind.includes('1'), cancelOthers = kind.includes('2');
  return {
    async read<T>(queryKey: QueryKey, signal: AbortSignal, request: () => Promise<T>): Promise<T> {
      if (kind === 'main') { const result = await request(); signal.throwIfAborted(); return result; }
      const reading: Reading = { queryHash: hashKey(queryKey), signal, outdated: false };
      readings.add(reading);
      try {
        for (;;) {
          reading.outdated = false;
          try {
            const result = await request();
            signal.throwIfAborted();
            if (!reading.outdated) return result;
          } catch (error) { if (!rereadFailed || signal.aborted || !reading.outdated) throw error; }
        }
      } finally { readings.delete(reading); }
    },
    invalidate() {
      if (kind === 'main') { void client.cancelQueries({ queryKey: rootKey }); void client.invalidateQueries({ queryKey: rootKey }).catch(() => {}); return; }
      for (const r of readings) r.outdated = true;
      if (cancelOthers) void client.cancelQueries(others);
      void client.invalidateQueries(others).catch(() => {});
    },
  };
}
const KINDS: Kind[] = ['main', '시안', '개발안(1)', '개발안(2)', '개발안(1+2)'];
const settle = () => vi.advanceTimersByTimeAsync(0);
beforeEach(() => { vi.useFakeTimers(); vi.spyOn(Math, 'random').mockReturnValue(0.5); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function open(kind: Kind, wrap: number, request: () => Promise<number>) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } } });
  const queryKey = ['a', 'x']; const r = reads(client, ['a'], kind);
  const observer = new QueryObserver(client, { queryKey, retry: () => client.getQueryData(queryKey) !== undefined, retryDelay: (n: number) => fullJitterDelayMs(n, RETRY_BACKOFF),
    queryFn: async ({ signal }) => { let v = await r.read(queryKey, AbortSignal.any([signal]), request); for (let i = 0; i < wrap; i++) v = await Promise.resolve(v); return v; } });
  observer.subscribe(() => {});
  return { r, observer };
}
it('답이 온 뒤 캐시에 적히기 전의 무효화', async () => {
  for (const first of [true, false]) for (const wrap of [0, 1, 3]) for (const kind of KINDS) {
    const stuck: number[] = [];
    for (let ticks = 0; ticks <= 14; ticks++) {
      let version = 0; const answers: (() => void)[] = [];
      const { r, observer } = open(kind, wrap, () => { const seen = version; return new Promise<number>((resolve) => answers.push(() => resolve(seen))); });
      const drain = async () => { await settle(); for (let a = answers.shift(); a; a = answers.shift()) { a(); await settle(); } };
      await settle();
      if (!first) { await drain(); version = 1; r.invalidate(); await settle(); }
      answers.shift()?.();
      for (let i = 0; i < ticks; i++) await Promise.resolve();
      version += 1; r.invalidate();
      await drain(); await vi.advanceTimersByTimeAsync(60_000); await drain();
      if (observer.getCurrentResult().data !== version) stuck.push(ticks);
      observer.destroy();
    }
    log(`경합 ${first ? '처음 읽기' : '다시 읽기'} wrap=${wrap} ${kind}: 옛 값으로 굳는 마이크로태스크 ${stuck.length ? stuck.join(',') : '없음'}`);
  }
});
it('서버가 실패하는 동안의 저장', async () => {
  for (const first of [true, false]) for (const latency of [0, 50, 400]) for (const gap of [10, 100, 300]) for (const kind of KINDS) {
    let healthy = true, version = 0, sent = 0, now = 0, most = 0;
    const { r, observer } = open(kind, 0, async () => {
      sent++; now++; most = Math.max(most, now); const seen = version;
      await new Promise((resolve) => setTimeout(resolve, latency)); now--;
      if (!healthy) throw new Error('503');
      return seen;
    });
    if (first) healthy = false; else { await vi.advanceTimersByTimeAsync(1000); healthy = false; }
    sent = 0; most = 0; let error = 0;
    observer.subscribe((s) => { if (s.isError) error++; });
    for (let i = 0; i < 20; i++) { version++; r.invalidate(); await vi.advanceTimersByTimeAsync(gap); }
    const during = sent; healthy = true; const at = Date.now();
    while (observer.getCurrentResult().data !== version && Date.now() - at < 60_000) await vi.advanceTimersByTimeAsync(10);
    log(`실패 ${first ? '처음' : '다시'} 답 ${latency}ms 저장 20번/${gap}ms ${kind}: 요청 ${during}, 함께 ${most}, 살아난 뒤 새 값 ${observer.getCurrentResult().data === version ? Date.now() - at + 'ms' : '안 옴'}, 오류 화면 ${error ? '보임' : '없음'}`);
    observer.destroy();
  }
});
it('마지막 저장이 실패하는 읽기에 걸렸을 때', async () => {
  for (const first of [true, false]) for (const failures of [0, 5]) for (const kind of KINDS) {
    let version = 0, healthy = true;
    const { r, observer } = open(kind, 0, async () => { const seen = version; const ok = healthy; await new Promise((resolve) => setTimeout(resolve, 400)); if (!ok) throw new Error('503'); return seen; });
    if (!first) { await vi.advanceTimersByTimeAsync(1000); }
    healthy = false; version++; r.invalidate();
    let guard = 0; while (failures && !first && (observer.getCurrentResult().failureCount < failures) && guard++ < 20000) await vi.advanceTimersByTimeAsync(10);
    if (failures && !first) { guard = 0; while (observer.getCurrentResult().failureCount === failures && guard++ < 6000) { await vi.advanceTimersByTimeAsync(10); if (guard > 2 && Date.now() && observer.getCurrentResult().fetchStatus === 'fetching' && guard * 10 > fullJitterDelayMs(failures - 1, RETRY_BACKOFF) + 100) break; } }
    else await vi.advanceTimersByTimeAsync(100);
    healthy = true; version++; r.invalidate(); const at = Date.now(); let error = false;
    while (observer.getCurrentResult().data !== version && Date.now() - at < 60_000) { await vi.advanceTimersByTimeAsync(10); error ||= observer.getCurrentResult().isError; }
    if (!(first && failures)) log(`마지막 저장 ${first ? '처음' : '다시'} 앞선 실패 ${failures} ${kind}: ${observer.getCurrentResult().data === version ? Date.now() - at + 'ms' : '60초 안에 안 옴'}, 오류 화면 ${error ? '보임' : '없음'}`);
    observer.destroy();
  }
}, 60_000);
