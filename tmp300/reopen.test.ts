import { appendFileSync } from 'node:fs';
import { afterEach, beforeEach, it, vi } from 'vitest';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';
const go = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const out = (s: string) => appendFileSync('/tmp/out.txt', `${s}\n`);
const unhandled: unknown[] = [];
process.on('unhandledRejection', (e) => unhandled.push(e));
beforeEach(() => { vi.useFakeTimers(); vi.spyOn(Math, 'random').mockReturnValue(0.5); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
const WEEK = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const;
function world() {
  const { transport } = createOnlineOnlyTransport();
  const s = { down: 'all' as 'all' | 'projects' | 'none', ms: { any: 1 } as Record<string, number>, version: 1, done: 0, sent: [] as string[], live: 0, maxLive: 0, signal: () => {} };
  const answer = async <T,>(name: string, down: boolean, make: () => T, signal?: AbortSignal): Promise<T> => {
    s.sent.push(name); if (name === 'summaries') s.maxLive = Math.max(s.maxLive, ++s.live);
    try {
      const value = down ? undefined : make();
      await new Promise((r) => setTimeout(r, down ? 1 : (s.ms[name] ?? s.ms.any)));
      signal?.throwIfAborted();
      if (down) throw new Error('503');
      return value as T;
    } finally { if (name === 'summaries') s.live--; }
  };
  const row = () => ({ ...task, status: s.done ? ('done' as const) : ('todo' as const), title: `v${s.version}`, version: s.version });
  transport.snapshot = (scope, signal) => answer(scope.kind, s.down === 'all' || (s.down === 'projects' && scope.kind === 'projects'), () => ({ tasks: [row()], projects: [project], cursor: s.version }), signal);
  transport.changes = ({ cursor }, signal) => answer('changes', s.down === 'all', () => ({ tasks: s.version > cursor ? [{ ...row(), syncSeq: s.version, deleted: false }] : [], projects: [], cursor: s.version, hasMore: false }), signal);
  transport.summaries = (signal) => answer('summaries', s.down === 'all', () => ({ projects: [{ ...project, totalCount: 9, doneCount: s.done }] }), signal);
  transport.update = (_input, signal) => answer('update', s.down === 'all', () => { s.version++; s.done++; return { task: row() }; }, signal);
  transport.subscribe = (on) => { s.signal = on; return () => { s.signal = () => {}; }; };
  return { s, data: createTaskServerCache('u1', transport, { realtime: true }) };
}
const settle = (p: Promise<unknown>) => { const r = { is: '응답 없음' }; p.then(() => { r.is = '열림'; }, (e: Error) => { r.is = `거절(${e.name}:${String(e.message).slice(0, 40)})`; }); return r; };
it('reopen', async () => {
  for (const speed of [{ any: 100, projects: 1000, summaries: 1000 }, { any: 700, projects: 300, summaries: 1500 }]) for (const outage of ['all', 'projects'] as const) for (const event of ['없음', '저장', '다른 기기의 변경', '저장 셋', '계정 바뀜'] as const) {
    let n = 0, opened = 0, stale = 0, sent = 0, maxLive = 0, after = 0, slowest = 0; const kinds = new Map<string, number>();
    for (let at = 0; at <= 4000; at += 50) {
      const { s, data } = world();
      s.down = outage;
      const first = [settle(data.preload(WEEK)), settle(data.preloadSummaries())];
      await go(100);
      if (first.some((f) => !f.is.startsWith('거절(Error:503'))) out(`처음 결과가 다름 ${first.map((f) => f.is)}`);
      s.down = 'none'; s.ms = speed; s.sent.length = 0;
      let openedAt = 0; const from = Date.now();
      const p = Promise.all([data.preload({ kind: 'projects' }), data.preloadSummaries()]); p.then(() => { openedAt = Date.now() - from; }, () => {});
      const r = settle(p);
      await go(at);
      let saves: { is: string }[] = [];
      if (event === '저장' || event === '저장 셋') for (let i = 0; i < (event === '저장' ? 1 : 3); i++) { saves.push(settle(data.commands.setTaskStatus({ taskId: 't1', status: 'done', task }))); await go(event === '저장' ? 0 : 300); }
      if (event === '다른 기기의 변경') { s.version++; s.done++; s.signal(); }
      if (event === '계정 바뀜') { const before = s.sent.length; void data.dispose(); await go(20_000); after += s.sent.length - before; n++; if (at < 1000 && r.is === '열림') kinds.set('끝난 세션이 열림', 1); if (r.is === '열림') opened++; else kinds.set(r.is, (kinds.get(r.is) ?? 0) + 1); continue; }
      await go(20_000);
      n++; if (r.is === '열림') { opened++; slowest = Math.max(slowest, openedAt); } else kinds.set(r.is, (kinds.get(r.is) ?? 0) + 1);
      for (const x of saves) if (x.is !== '열림') kinds.set(`저장 ${x.is}`, (kinds.get(`저장 ${x.is}`) ?? 0) + 1);
      if (r.is === '열림' && [...data.summaryView().values()][0]?.doneCount !== s.done) stale++;
      sent += s.sent.filter((x) => x === 'summaries').length; maxLive = Math.max(maxLive, s.maxLive);
      await data.dispose();
    }
    out(`reopen | 저장·변경 ${speed.any}ms 프로젝트 ${speed.projects}ms 집계 ${speed.summaries}ms | 실패한 것 ${outage}, 다시 여는 중 ${event} | ${n}개 중 열림 ${opened} | 그 밖 ${JSON.stringify([...kinds])} | 끝에 옛 값 ${stale} | 집계 요청 합 ${sent}, 동시에 많아야 ${maxLive}, 가장 늦게 열림 ${slowest}ms | 세션 끝난 뒤 요청 ${after}`);
  }
  vi.useRealTimers(); await new Promise((r) => setTimeout(r, 20)); out(`reopen | 처리하지 않은 거절 ${unhandled.length} ${String(unhandled[0] ?? '')}`);
}, 300_000);
