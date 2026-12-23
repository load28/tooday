import { appendFileSync } from 'node:fs';
import type { TaskScope } from '@tooday/shared';
import { it, vi } from 'vitest';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';

const out = (line: string) => appendFileSync('/tmp/out.txt', `${line}\n`);
const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const satisfies TaskScope;
const RTT = 100;
type Turn = { go: () => void; dead: boolean };
function bff(work: () => number) {
  let busy = 0; const line: Turn[] = []; const s = { sent: 0, refused: 0, most: 0, waited: 0, open: 0, mostOpen: 0 };
  const next = () => { while (busy < 2) { const t = line.shift(); if (!t) return; if (t.dead) continue; busy += 1; t.go(); } };
  const nap = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  async function serve<T>(sig: AbortSignal, value: () => T): Promise<T> {
    s.sent += 1; s.open += 1; s.mostOpen = Math.max(s.mostOpen, s.open);
    try {
      await nap(RTT / 2); sig.throwIfAborted();
      const at = Date.now();
      const got = await new Promise<boolean>((ok) => { const t: Turn = { dead: false, go: () => ok(true) }; line.push(t); s.most = Math.max(s.most, line.length); setTimeout(() => { if (line.includes(t)) { t.dead = true; line.splice(line.indexOf(t), 1); ok(false); } }, 10_000); next(); });
      s.waited = Math.max(s.waited, Date.now() - at);
      if (!got) { s.refused += 1; await nap(RTT / 2); throw new Error('503'); }
      await nap(work()); const v = value(); busy -= 1; next();
      await nap(RTT / 2); sig.throwIfAborted(); return v;
    } finally { s.open -= 1; }
  }
  return { s, serve };
}
async function until(p: Promise<unknown>, max = 120_000) { const t0 = Date.now(); let end: string | undefined; void p.then(() => { end = `${Date.now() - t0}ms`; }, () => { end = `실패(${Date.now() - t0}ms)`; }); while (!end && Date.now() - t0 < max) await vi.advanceTimersByTimeAsync(10); return end ?? '안 끝남'; }
it('BFF 줄', async () => {
  vi.useFakeTimers(); vi.spyOn(Math, 'random').mockReturnValue(0.5);
  process.on('unhandledRejection', () => {});
  for (const ms of [1000, 1500, 2000, 2500, 3000, 4000, 5000, 6000]) for (const tabs of [5]) for (const free of [false, true]) {
    const b = bff(() => ms);
    const make = () => {
      const { transport } = createOnlineOnlyTransport(); let signal = () => {};
      transport.snapshot = (_s, sig) => free && _s.kind === 'projects' ? new Promise((ok) => setTimeout(() => ok({ tasks: [], projects: [project], cursor: 1 }), ms + RTT)) : b.serve(sig, () => ({ tasks: [task], projects: [project], cursor: 1 }));
      transport.changes = (_c, sig) => b.serve(sig, () => ({ tasks: [], projects: [], cursor: 1, hasMore: false }));
      transport.summaries = (sig) => b.serve(sig, () => ({ projects: [] }));
      transport.subscribe = (cb) => { signal = cb; return () => {}; };
      return { data: createTaskServerCache('u1', transport), signal: () => signal() };
    };
    const all = Array.from({ length: tabs }, make);
    const first = await until(Promise.allSettled(all.map(({ data }) => data.preload(week))).then((r) => { if (r.some((x) => x.status === 'rejected')) throw 0; }));
    const boot = { ...b.s };
    await vi.advanceTimersByTimeAsync(60_000);
    const c = all[0] as ReturnType<typeof make>;
    c.signal(); await vi.advanceTimersByTimeAsync(5);
    const burst = await until(Promise.all([c.data.preload({ kind: 'task', id: 't1' }), c.data.preload({ kind: 'project', projectId: 'p1' }), c.data.preload({ kind: 'project', projectId: 'p2' }), c.data.preloadSummaries()]));
    out(`BFF 일 ${ms}ms 탭 ${tabs} ${free ? '프로젝트 요청 없음' : '그대로'}: 첫 화면 ${first} (요청 ${boot.sent}, 함께 ${boot.mostOpen}, 줄 ${boot.most}, 기다림 ${boot.waited}, 503 ${boot.refused}) / 화면 넷 함께 ${burst} (함께 ${b.s.mostOpen}, 기다림 ${b.s.waited}, 503 ${b.s.refused - boot.refused})`);
    for (const { data } of all) await data.dispose();
    await vi.advanceTimersByTimeAsync(60_000);
  }
}, 100_000);
