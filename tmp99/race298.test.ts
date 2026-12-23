import { appendFileSync } from 'node:fs';
import { hashKey, onlineManager, type Query, QueryClient, type QueryKey, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, it, vi } from 'vitest';
import { fullJitterDelayMs } from '@/shared/backoff';
import { RETRY_BACKOFF } from '@/entities/task/change-feed';

const log = (line: string) => appendFileSync('/tmp/race.txt', `${line}\n`);
interface Reading { queryHash: string; signal: AbortSignal; outdated: boolean }
type Kind = 'main' | '시안' | '개발안(1)' | '개발안(2)' | '개발안(1+2)' | '미룸';
function reads(client: QueryClient, rootKey: QueryKey, kind: Kind) {
  const readings = new Set<Reading>();
  const others = { queryKey: rootKey, predicate: ({ queryHash }: Query) => ![...readings].some((r) => r.queryHash === queryHash && !r.signal.aborted) };
  const rereadFailed = kind.includes('1'), cancelOthers = kind.includes('2') || kind === '미룸';
  const reread = (filters: object) => { void client.cancelQueries(filters); void client.invalidateQueries(filters).catch(() => {}); };
  return {
    async read<T>(queryKey: QueryKey, signal: AbortSignal, request: () => Promise<T>): Promise<T> {
      if (kind === 'main') { const result = await request(); signal.throwIfAborted(); return result; }
      if (kind === '미룸') {
        const reading: Reading = { queryHash: hashKey(queryKey), signal, outdated: false };
        readings.add(reading);
        try { const result = await request(); signal.throwIfAborted(); return result; }
        finally { readings.delete(reading); if (reading.outdated && !signal.aborted) reread({ queryKey, exact: true }); }
      }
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
const KINDS: Kind[] = ['main', '개발안(1+2)', '미룸'];
const settle = () => vi.advanceTimersByTimeAsync(0);
beforeEach(() => { vi.useFakeTimers(); vi.spyOn(Math, 'random').mockReturnValue(0.5); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function open(kind: Kind, wrap: number, request: (signal: AbortSignal) => Promise<number>) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } } });
  client.mount(); const queryKey = ['a', 'x']; const r = reads(client, ['a'], kind);
  const observer = new QueryObserver(client, { queryKey, retry: () => client.getQueryData(queryKey) !== undefined, retryDelay: (n: number) => fullJitterDelayMs(n, RETRY_BACKOFF),
    queryFn: async ({ signal }) => { let v = await r.read(queryKey, AbortSignal.any([signal]), () => request(signal)); for (let i = 0; i < wrap; i++) v = await Promise.resolve(v); return v; } });
  let leave = observer.subscribe(() => {});
  return { r, observer, client, leave: () => leave(), back: () => { leave = observer.subscribe(() => {}); } };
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

it('처음 읽는 중에 바뀌고 연결이 끊김, 간격', async () => {
  for (const order of [0, 1]) for (const kind of KINDS) {
    let version = 0, online = true, sent = 0; const times: number[] = [];
    onlineManager.setOnline(true);
    const o = open(kind, 0, async () => { sent++; times.push(Date.now()); const seen = version; await new Promise((resolve) => setTimeout(resolve, 100)); if (!online) throw new Error('offline'); return seen; });
    await vi.advanceTimersByTimeAsync(10); if (order) { online = false; onlineManager.setOnline(false); } version++; o.r.invalidate(); if (!order) { online = false; onlineManager.setOnline(false); }
    await vi.advanceTimersByTimeAsync(5000); const r = o.observer.getCurrentResult(); const during = `${r.status}/${r.fetchStatus}`;
    online = true; onlineManager.setOnline(true); await vi.advanceTimersByTimeAsync(1000);
    log(`연결 끊김 ${order ? '끊긴 뒤 바뀜' : '바뀐 뒤 끊김'} ${kind}: 끊긴 동안 ${during}, 이어진 뒤 ${o.observer.getCurrentResult().status} 값 ${o.observer.getCurrentResult().data}/${version}, 요청 ${sent}`);
    o.observer.destroy(); online = true;
    let healthy = true; version = 0; const at: number[] = [];
    const q = open(kind, 0, async () => { at.push(Date.now()); const seen = version; await new Promise((resolve) => setTimeout(resolve, 100)); if (!healthy) throw new Error('503'); return seen; });
    await vi.advanceTimersByTimeAsync(1000); healthy = false; version++; q.r.invalidate();
    while (q.observer.getCurrentResult().failureCount < 4) await vi.advanceTimersByTimeAsync(10);
    const n = at.length; while (at.length === n) await vi.advanceTimersByTimeAsync(10);
    version++; q.r.invalidate(); const from = Date.now(); await vi.advanceTimersByTimeAsync(20_000);
    log(`간격 ${kind}: 네 번 실패 뒤 읽는 중의 저장부터 요청까지 ${at.slice(n + 1).map((t) => ((t - from) / 1000).toFixed(1)).join(', ')}초`);
    q.observer.destroy();
  }
});
it('무작위 순서', async () => {
  let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const N = 3000; const pick = () => { const x = rnd(); return x < 0.4 ? 'save' : x < 0.48 ? 'down' : x < 0.58 ? 'up' : x < 0.66 ? 'leave' : x < 0.78 ? 'back' : x < 0.84 ? 'off' : x < 0.92 ? 'on' : 'wait'; };
  const scripts = Array.from({ length: N }, () => ({ latency: [0, 40, 150, 400][Math.floor(rnd() * 4)] ?? 0, steps: Array.from({ length: 14 }, () => ({ what: pick(), then: [0, 0, 20, 100, 300, 2000][Math.floor(rnd() * 6)] ?? 0 })) }));
  const base: { sent: number; stale: boolean; error: boolean }[] = [];
  for (const kind of KINDS) {
    const c = { stale: 0, error: 0, most: 0, over: 0, sent: 0, onlyHere: 0, onlyMain: 0, sample: '' };
    for (const [i, { latency, steps }] of scripts.entries()) {
      onlineManager.setOnline(true); let version = 0, sent = 0, watching = true, online = true, healthy = true, now = 0, most = 0;
      const o = open(kind, i % 3, async (signal) => {
        sent++; now++; most = Math.max(most, now); const seen = version; const ok = online && healthy;
        const gone = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
        try { await Promise.race([gone, new Promise((resolve) => setTimeout(resolve, latency))]); } finally { now--; }
        if (!ok || !online) throw new Error('x'); return seen;
      });
      await vi.advanceTimersByTimeAsync(i % 2 ? 1000 : 0);
      for (const { what, then } of steps) {
        if (what === 'save') { version++; o.r.invalidate(); }
        if (what === 'down') healthy = false; if (what === 'up') healthy = true;
        if (what === 'leave' && watching) { watching = false; o.leave(); }
        if (what === 'back' && !watching) { watching = true; o.back(); }
        if (what === 'off') { online = false; onlineManager.setOnline(false); }
        if (what === 'on') { online = true; onlineManager.setOnline(true); }
        if (then) await vi.advanceTimersByTimeAsync(then); else await Promise.resolve();
      }
      const requests = sent; online = true; healthy = true; onlineManager.setOnline(true); if (!watching) o.back();
      await vi.advanceTimersByTimeAsync(90_000);
      const r = o.observer.getCurrentResult(); const stale = r.status !== 'error' && r.data !== version, error = r.status === 'error';
      if (kind === 'main') base[i] = { sent: requests, stale, error };
      const b = base[i]; if (stale) c.stale++; if (error) c.error++; c.sent += requests; c.most = Math.max(c.most, most); if (requests > (b?.sent ?? 0)) c.over++;
      const bad = stale || error, baseBad = b?.stale || b?.error;
      if (bad && !baseBad) { c.onlyHere++; c.sample ||= `${stale ? '옛 값 ' + r.status + '/' + r.fetchStatus : '오류'} 답 ${latency}ms 시작 ${i % 2}: ${steps.map((x) => x.what + '+' + x.then).join(' ')}`; }
      if (!bad && baseBad) c.onlyMain++;
      o.observer.destroy(); o.client.unmount(); o.client.clear();
    }
    log(`무작위 ${N}개 ${kind}: 끝에 옛 값 ${c.stale}, 끝에 오류 ${c.error}, 이것만 나쁨 ${c.onlyHere}, main만 나쁨 ${c.onlyMain}, 요청 합 ${c.sent}, main보다 많은 것 ${c.over}${c.sample && ` | ${c.sample}`}`);
  }
}, 170_000);
