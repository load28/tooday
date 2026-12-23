import { appendFileSync } from 'node:fs';
import type { TaskScope } from '@tooday/shared';
import { it, vi } from 'vitest';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';

const out = (line: string) => appendFileSync(process.env.OUT ?? '/tmp/out.txt', `${line}\n`);
const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const satisfies TaskScope;
const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((ok, no) => { const h = setTimeout(ok, ms); signal.addEventListener('abort', () => { clearTimeout(h); no(signal.reason); }); });
function make(ms: { snap: number; delta: number; agg: number }) {
  const { transport } = createOnlineOnlyTransport();
  const asked: string[] = [];
  let signal = () => {};
  const t0 = Date.now();
  const note = (x: string) => asked.push(`${x}@${Date.now() - t0}`);
  transport.snapshot = async (scope, s) => { note(scope.kind); await sleep(ms.snap, s); return { tasks: [task], projects: [project], cursor: 1 }; };
  transport.changes = async (_c, s) => { note('changes'); await sleep(ms.delta, s); return { tasks: [], projects: [], cursor: 1, hasMore: false }; };
  transport.summaries = async (s) => { note('summaries'); await sleep(ms.agg, s); return { projects: [] }; };
  transport.subscribe = (cb) => { signal = cb; return () => {}; };
  return { data: createTaskServerCache('u1', transport), asked, ms, signal: () => signal() };
}
async function time(p: Promise<unknown>) { const t0 = Date.now(); let end = -1; void p.then(() => { end = Date.now() - t0; }, () => { end = -2; }); for (let i = 0; i < 700 && end === -1; i++) await vi.advanceTimersByTimeAsync(100); return end; }
it('여는 시간', async () => {
  vi.useFakeTimers();
  for (const ms of [50, 100, 300, 1000]) {
    const a = make({ snap: ms, delta: ms, agg: ms });
    out(`첫 화면(오늘) 왕복 ${ms}: ${await time(a.data.preload(week))}ms ${a.asked.join(' ')}`);
    await vi.advanceTimersByTimeAsync(10_000); out(`   그 뒤 요청 ${a.asked.join(' ')}`);
    const b = make({ snap: ms, delta: ms, agg: ms });
    out(`첫 화면(프로젝트) 왕복 ${ms}: ${await time(Promise.all([b.data.preload({ kind: 'projects' }), b.data.preloadSummaries()]))}ms ${b.asked.join(' ')}`);
  }
  for (const hang of [3000, 30_000]) {
    const c = make({ snap: 100, delta: 100, agg: 100 });
    await time(c.data.preload(week)); await vi.advanceTimersByTimeAsync(5000);
    c.ms.delta = hang; c.signal(); await vi.advanceTimersByTimeAsync(10);
    out(`델타가 ${hang}ms 걸리는 중에 업무 상세 열기: ${await time(c.data.preload({ kind: 'task', id: 't1' }))}ms`);
    const d = make({ snap: 100, delta: 100, agg: 100 });
    await time(d.data.preload(week)); await vi.advanceTimersByTimeAsync(5000);
    d.ms.snap = hang; void d.data.preload({ kind: 'project', projectId: 'p1' }).catch(() => {}); await vi.advanceTimersByTimeAsync(10); d.ms.snap = 100;
    out(`프로젝트 상세가 ${hang}ms 걸리는 중에 업무 상세 열기: ${await time(d.data.preload({ kind: 'task', id: 't1' }))}ms`);
  }
}, 60_000);
