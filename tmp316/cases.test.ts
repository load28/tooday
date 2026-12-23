import { appendFileSync } from 'node:fs';
import { focusManager, onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, it, vi } from 'vitest';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { AccountChangedError } from '@/entities/task/ports';
import { createTaskServerCache } from '@/entities/task/server-cache';
const go = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const out = (s: string) => appendFileSync('/tmp/out.txt', `${s}\n`);
const unhandled: unknown[] = []; process.on('unhandledRejection', (e) => unhandled.push(e));
beforeEach(() => { vi.useFakeTimers(); vi.spyOn(Math, 'random').mockReturnValue(0.5); vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { focusManager.setFocused(undefined); onlineManager.setOnline(true); vi.useRealTimers(); vi.restoreAllMocks(); });
const WEEK = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const;
function world() {
  const { transport } = createOnlineOnlyTransport();
  const s = { bad: (_: string): Error | undefined => undefined, ms: 1, sent: [] as string[], serving: 0, max: 0 };
  const call = async <T,>(name: string, value: T, signal?: AbortSignal): Promise<T> => {
    s.sent.push(name); const e = s.bad(name) ?? (onlineManager.isOnline() ? undefined : new TypeError('Failed to fetch')); const ms = e ? 1 : s.ms;
    if (name === 'summaries') { s.max = Math.max(s.max, ++s.serving); setTimeout(() => { s.serving--; }, ms); }
    await new Promise((r) => setTimeout(r, ms)); signal?.throwIfAborted(); if (e) throw e; return value;
  };
  transport.snapshot = (scope, sig) => call(scope.kind, { tasks: [task], projects: [project], cursor: 1 }, sig);
  transport.changes = (_i, sig) => call('changes', { tasks: [], projects: [], cursor: 1, hasMore: false }, sig);
  transport.summaries = (sig) => call('summaries', { projects: [{ ...project, totalCount: 1, doneCount: 0 }] }, sig);
  return { s, transport, data: createTaskServerCache('u1', transport, { realtime: true }) };
}
const settle = (p: Promise<unknown>) => { const r = { is: '응답 없음' }; p.then(() => { r.is = '열림'; }, (e: Error) => { r.is = `거절(${e?.name}:${String(e?.message).slice(0, 50)})`; }); return r; };
const down = () => new Error('503');
it('overlap: 창으로 돌아온 직후 다시 열기', async () => {
  for (const which of ['집계만 실패', '모두 실패'] as const) for (const gap of [0, 50, 300, 900, 1500]) {
    const { s, data } = world(); s.bad = (n) => (which === '모두 실패' || n === 'summaries' ? down() : undefined);
    settle(data.preload({ kind: 'projects' })); settle(data.preloadSummaries()); await go(100);
    s.bad = () => undefined; s.ms = 1000; s.sent.length = 0;
    focusManager.setFocused(false); focusManager.setFocused(true); await go(gap);
    const r = settle(Promise.all([data.preload({ kind: 'projects' }), data.preloadSummaries()])); await go(10_000);
    out(`overlap | ${which}, 창으로 돌아오고 ${gap}ms 뒤 열기: ${r.is}, 요청 ${s.sent.join(',')}, 서버가 함께 센 집계 ${s.max}`); await data.dispose();
  }
});
it('offline: 연결이 끊긴 채 다시 열기', async () => {
  for (const which of ['집계만 실패', '모두 실패'] as const) {
    const { s, data } = world(); s.bad = (n) => (which === '모두 실패' || n === 'summaries' ? down() : undefined);
    settle(data.preload({ kind: 'projects' })); settle(data.preloadSummaries()); await go(100);
    s.bad = () => undefined; onlineManager.setOnline(false); s.sent.length = 0;
    const a = settle(data.preload({ kind: 'projects' })); const b = settle(data.preloadSummaries()); await go(30_000); const during = `프로젝트 ${a.is}, 집계 ${b.is}`;
    await go(600_000); const long = `프로젝트 ${a.is}, 집계 ${b.is}`; onlineManager.setOnline(true); await go(5000);
    const c = settle(Promise.all([data.preload({ kind: 'projects' }), data.preloadSummaries()])); await go(5000);
    out(`offline | ${which}: 끊긴 채 30초 [${during}], 10분 [${long}], 돌아오면 집계 ${b.is}, 다시 열기 ${c.is}, 요청 ${s.sent.join(',')}`); await data.dispose();
  }
});
it('dispose: 다시 여는 답이 온 바로 뒤 세션이 끝남', async () => {
  const kinds = new Map<string, number>(); let late = 0, timers = 0;
  for (let ticks = 0; ticks < 80; ticks++) for (const again of [true, false]) {
    const { s, transport, data } = world(); if (again) { s.bad = down; settle(data.preload(WEEK)); settle(data.preloadSummaries()); await go(50); s.bad = () => undefined; }
    let ok!: (v: any) => void; const slow = transport.snapshot; transport.snapshot = (scope, sig) => (scope.kind === 'projects' ? new Promise((r) => { ok = r; }) : slow(scope, sig));
    const rs = [settle(data.preload(WEEK)), settle(data.preloadSummaries())]; await go(10); ok?.({ tasks: [], projects: [project], cursor: 1 });
    for (let i = 0; i < ticks; i++) await Promise.resolve();
    const n = s.sent.length; const d = data.dispose(); await go(0); await d; await go(1000); late += s.sent.length - n; await go(700_000); timers += vi.getTimerCount();
    const k = `${again ? '다시' : '처음'} ${rs.map((x) => x.is).join('/')}`; kinds.set(k, (kinds.get(k) ?? 0) + 1); vi.clearAllTimers();
  }
  out(`dispose | ${JSON.stringify([...kinds])} | 끝난 뒤 요청 ${late}, 남은 타이머 ${timers}`);
});
it('holds: 실패와 다시 열기를 되풀이해도 범위가 버려지는가', async () => {
  for (const times of [0, 1, 3]) {
    const { s, data } = world(); const keep = data.tasks.subscribeChanges(() => {}); let subs = 0; void subs;
    s.bad = (n) => (n === 'range' ? down() : undefined); for (let i = 0; i < times; i++) { settle(data.preload(WEEK)); await go(50); }
    s.bad = () => undefined; const r = settle(data.preload(WEEK)); await go(50); const loaded = data.dehydrate().scopes.map((x) => x.kind).join(',');
    await data.taskView(WEEK).cleanup(); await go(299_000); const before = data.dehydrate().scopes.length; await go(2000); const after = data.dehydrate().scopes.length;
    out(`holds | 실패 ${times}번 뒤 ${r.is}, 받은 범위 ${loaded}, 놓은 뒤 299초 ${before} → 301초 ${after}, 요청 ${s.sent.join(',')}`); keep.unsubscribe(); await data.dispose();
  }
});
it('normal: 실패가 없을 때 요청', async () => {
  const { s, data } = world(); const r = settle(Promise.all([data.preload(WEEK), data.preload({ kind: 'projects' }), data.preloadSummaries(), data.preload({ kind: 'task', id: 't1' })])); await go(100);
  out(`normal | ${r.is} 요청 ${[...s.sent].sort().join(',')}`); await data.dispose();
});
it('account: 계정이 바뀌어 거절됨', async () => {
  const { s, data } = world(); s.bad = () => new AccountChangedError(); const ns: string[] = [];
  for (let i = 0; i < 3; i++) { const b = s.sent.length; const r = settle(Promise.all([data.preload({ kind: 'projects' }), data.preloadSummaries()])); await go(5000); ns.push(`${r.is}×${s.sent.length - b}`); }
  const b = s.sent.length; await go(660_000); out(`account | 세 번 열기 ${ns.join(' ')} | 11분 가만히 ${s.sent.length - b}`); await data.dispose();
});
it('storm: 장애 중 여러 화면이 함께, 되풀이해 엶', async () => {
  for (const ms of [1, 4000]) {
    const { s, transport, data } = world(); s.bad = down; const snap = transport.snapshot, sum = transport.summaries; const wait = () => new Promise((r) => setTimeout(r, ms)); transport.snapshot = async (a, b) => { await wait(); return snap(a, b); }; transport.summaries = async (a) => { await wait(); return sum(a); };
    let opens = 0; for (let t = 0; t < 10_000; t += 200) { settle(data.preload({ kind: 'projects' })); settle(data.preloadSummaries()); settle(data.preload(WEEK)); opens += 3; await go(200); }
    await go(20_000); const c = (k: string) => s.sent.filter((x) => x === k).length;
    out(`storm | 답이 ${ms}ms 뒤 실패, 10초 동안 0.2초마다 세 가지를 엶(${opens}번): 프로젝트 ${c('projects')}, 주 ${c('range')}, 집계 ${c('summaries')}`); await data.dispose();
  }
});
it('after', async () => { vi.useRealTimers(); await new Promise((r) => setTimeout(r, 20)); out(`cases | 처리 안 한 거절 ${unhandled.length} ${String(unhandled[0] ?? '')}`); });
