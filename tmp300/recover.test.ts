import { appendFileSync } from 'node:fs';
import { focusManager, onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, it, vi } from 'vitest';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache, type TaskServerCache } from '@/entities/task/server-cache';
const go = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const out = (s: string) => appendFileSync('/tmp/out.txt', `${s}\n`);
beforeEach(() => { vi.useFakeTimers(); vi.spyOn(Math, 'random').mockReturnValue(0.5); });
afterEach(() => { focusManager.setFocused(undefined); onlineManager.setOnline(true); vi.useRealTimers(); vi.restoreAllMocks(); });
const WEEK = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const;
const NEXT = { kind: 'range', from: '2026-09-21', to: '2026-09-27' } as const;
const SCREENS: Record<string, (d: TaskServerCache) => Promise<unknown>> = {
  오늘: (d) => d.preload(WEEK),
  다른주: (d) => d.preload(NEXT),
  프로젝트목록: (d) => Promise.all([d.preload({ kind: 'projects' }), d.preloadSummaries()]),
  프로젝트상세: (d) => d.preload({ kind: 'project', projectId: 'p1' }),
  업무상세: (d) => d.preload({ kind: 'task', id: 't1' }),
  인사이트: (d) => d.preload({ kind: 'projects' }),
  저장: (d) => d.commands.setTaskStatus({ taskId: 't1', status: 'done', task }),
  만들기: (d) => d.commands.createTask({ id: 'x', title: 'x', projectId: null, date: '2026-09-16', startAt: '09:00', durationMin: 30 }),
};
function world() {
  const { transport } = createOnlineOnlyTransport();
  const s = { down: (_now: number) => false, cutAt: Number.POSITIVE_INFINITY, ms: 1, done: 0, sent: 0 };
  const answer = async <T,>(make: () => T): Promise<T> => { s.sent++; const at = Date.now(); if (s.down(at)) { await new Promise((r) => setTimeout(r, 1)); throw new Error('503'); } const value = make(); if (at < s.cutAt && at + s.ms > s.cutAt) { await new Promise((r) => setTimeout(r, s.cutAt - at)); throw new Error('503'); } await new Promise((r) => setTimeout(r, s.ms)); return value; };
  transport.snapshot = (scope) => answer(() => ({ tasks: scope === NEXT ? [] : [task], projects: [project], cursor: 1 }));
  transport.changes = () => answer(() => ({ tasks: [], projects: [], cursor: 1, hasMore: false }));
  transport.summaries = () => answer(() => ({ projects: [{ ...project, totalCount: 9, doneCount: s.done }] }));
  const update = transport.update; transport.update = (input, signal) => answer(() => { s.done++; }).then(() => update(input, signal));
  return { s, data: createTaskServerCache('u1', transport, { realtime: true }) };
}
async function result(work: () => Promise<unknown>, ms = 5000) { let r = '응답 없음'; try { void work().then(() => { r = '열림'; }, (e: Error) => { r = `거절(${e.name}: ${e.message.slice(0, 60)})`; }); } catch (e) { r = `던짐(${(e as Error).name})`; } await go(ms); return r; }
it('pairs: 화면 하나가 실패한 뒤 서버가 살아나면 다른 화면마다', async () => {
  for (const [a, open] of Object.entries(SCREENS)) {
    const cells: string[] = [];
    for (const [b, then] of Object.entries(SCREENS)) {
      const { s, data } = world();
      s.down = () => true; const first = await result(() => open(data)); s.down = () => false;
      cells.push(`${b}=${(await result(() => then(data)))}${first.startsWith('거절') ? '' : `[처음 ${first}]`}`);
      await data.dispose();
    }
    out(`pairs | ${a} 실패 → ${cells.join(', ')}`);
  }
}, 60_000);
it('outage: 서버 전체가 멈추는 때를 고르게 놓고, 살아난 뒤 화면마다 다시 연다', async () => {
  for (const inflight of ['answered', 'dropped'] as const) for (const saves of ['fail', 'succeed'] as const) {
    let cases = 0, saved = 0, savedFailed = 0, failed = 0, stuck = 0, wrong = 0; const readMs = 1000, length = 1500; const kinds = new Map<string, number>();
    for (let saveAt = 0.1; saveAt < 1; saveAt += 0.2) for (let start = -length - 100; start <= 3 * readMs; start += 75) {
      const { s, data } = world();
      void data.preload({ kind: 'projects' }).catch(() => {}); await go(5);
      s.ms = readMs; const from = Date.now() + start;
      s.down = (now) => now >= from && now < from + length; if (inflight === 'dropped') s.cutAt = from;
      let opened = '응답 없음'; void data.preloadSummaries().then(() => { opened = '열림'; }, () => { opened = '거절'; });
      await go(saveAt * readMs);
      const down = s.down; if (saves === 'succeed') { s.down = () => false; }
      void data.commands.setTaskStatus({ taskId: 't1', status: 'done', task }).catch(() => {}); await go(0); s.down = down;
      await go(3 * readMs + 100 + length);
      cases++; if (s.done) saved++; if (opened !== '열림') { failed++; if (s.done) savedFailed++; } s.cutAt = Number.POSITIVE_INFINITY;
      s.ms = 1; s.down = () => false; await go(1000);
      const results: string[] = [];
      for (const [name, open] of Object.entries(SCREENS)) results.push(`${name}:${await result(() => open(data), 1000)}`);
      const bad = results.filter((r) => !r.endsWith('열림')); if (bad.length) { stuck++; kinds.set(bad.map((b) => b.split(':')[0]).join('+'), (kinds.get(bad.map((b) => b.split(':')[0]).join('+')) ?? 0) + 1); }
      else { await go(2000); if ([...data.summaryView().values()][0]?.doneCount !== s.done) wrong++; }
      await data.dispose();
    }
    out(`outage | 돌던 요청 ${inflight}, 저장 ${saves} | 순서 ${cases}(저장 성공 ${saved}, 그중 처음 읽기 실패 ${savedFailed}) | 프로젝트 집계 처음 읽기 실패 ${failed} | 서버가 산 뒤에도 안 열리는 화면이 있음 ${stuck} ${JSON.stringify([...kinds])} | 열렸는데 옛 값 ${wrong}`);
  }
}, 300_000);
it('ways: 처음 읽기 실패 뒤 저절로 되살아나는가', async () => {
  for (const how of ['가만히 1분', '창 다시 봄', '연결 회복', '6분', '11분']) {
    const { s, data } = world(); s.down = () => true; await result(() => SCREENS.프로젝트목록?.(data) as Promise<unknown>); s.down = () => false; const before = s.sent;
    if (how === '창 다시 봄') { focusManager.setFocused(false); focusManager.setFocused(true); } if (how === '연결 회복') { onlineManager.setOnline(false); onlineManager.setOnline(true); }
    await go(how === '6분' ? 360_000 : how === '11분' ? 660_000 : 60_000);
    const sent = s.sent - before; out(`ways | ${how}: 프로젝트 ${data.projectView().status} 집계 ${data.summaryView().status}, 저절로 보낸 요청 ${sent}, 다시 열기 ${await result(() => SCREENS.프로젝트목록?.(data) as Promise<unknown>)}`);
    await data.dispose();
  }
}, 60_000);
it('retries: 장애가 이어질 때 다시 열 때마다 보내는 요청', async () => {
  const { s, data } = world(); s.down = () => true; const n: number[] = [];
  for (let i = 0; i < 5; i++) { const b = s.sent; await result(() => SCREENS.프로젝트목록?.(data) as Promise<unknown>, 3000); n.push(s.sent - b); }
  out(`retries | 장애 중 프로젝트 화면을 다섯 번 열 때 나간 요청 ${n.join(',')}`); await data.dispose();
});
