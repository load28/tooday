import { appendFileSync } from 'node:fs';
import type { TaskScope } from '@tooday/shared';
import { it, vi } from 'vitest';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';
const out = (line: string) => appendFileSync('/tmp/out.txt', `${line}\n`);
const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const satisfies TaskScope;
const board = { kind: 'project', projectId: 'p1' } as const satisfies TaskScope;
const sleep = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
type Mode = 'ok' | 'hang' | 'fail' | 'slow';
function make(modes: Partial<Record<TaskScope['kind'], Mode>>) {
  const { transport } = createOnlineOnlyTransport(); const asked: string[] = [];
  transport.snapshot = async (scope) => { asked.push(scope.kind); const mode = modes[scope.kind] ?? 'ok'; if (mode === 'hang') { await sleep(30_000); throw new Error('timeout'); } await sleep(mode === 'slow' ? 5_000 : 100); if (mode === 'fail') throw new Error('503'); return { tasks: scope.kind === 'projects' ? [] : [task], projects: [project], cursor: 1 }; };
  return { data: createTaskServerCache('u1', transport), asked };
}
async function time(p: Promise<unknown>) { const t0 = Date.now(); let end = ''; void p.then(() => { end = `${Date.now() - t0}ms`; }, () => { end = `오류(${Date.now() - t0}ms)`; }); for (let i = 0; i < 4500 && !end; i++) await vi.advanceTimersByTimeAsync(10); return end || '45초+'; }
it('하나만', async () => {
  vi.useFakeTimers(); process.on('unhandledRejection', () => {});
  const opens = { '프로젝트 목록': (d: ReturnType<typeof make>['data']) => d.preload({ kind: 'projects' }), 집계: (d: ReturnType<typeof make>['data']) => d.preloadSummaries(), 만들기: (d: ReturnType<typeof make>['data']) => d.commands.createTask({ ...task, id: 'n' }), '다른 업무 화면': (d: ReturnType<typeof make>['data']) => d.preload(board) };
  for (const [name, modes] of Object.entries({ '오늘이 5초': { range: 'slow' }, '오늘이 멈춤': { range: 'hang' }, '오늘이 계속 실패': { range: 'fail' }, '프로젝트 요청이 멈춤': { projects: 'hang' }, '프로젝트 요청이 계속 실패': { projects: 'fail' } } as Record<string, Partial<Record<TaskScope['kind'], Mode>>>)) {
    const line: string[] = [];
    for (const [what, open] of Object.entries(opens)) { const { data } = make(modes); void data.preload(week).catch(() => {}); await vi.advanceTimersByTimeAsync(10); line.push(`${what} ${await time(open(data))}`); }
    const { data, asked } = make(modes); const at = Date.now(); let ready = ''; data.projects.on('status:change', ({ status }) => { ready += `${status}@${Date.now() - at} `; });
    const first = await time(data.preload(week)); await vi.advanceTimersByTimeAsync(90_000 - (Date.now() - at)); const n = asked.length;
    out(`${name}: ${line.join(', ')} | 오늘 자체 ${first}, 90초 동안 요청 ${n} (${asked.join(' ')}), 프로젝트 원본 ${ready}`);
  }
  { const { data, asked } = make({ range: 'fail', project: 'hang' }); const at = Date.now(); let ready = ''; data.projects.on('status:change', ({ status }) => { ready += `${status}@${Date.now() - at} `; }); void data.preload(week).catch(() => {}); void data.preload(board).catch(() => {}); await vi.advanceTimersByTimeAsync(40_000); out(`오늘 실패 + 프로젝트 상세 멈춤, 아무도 더 안 엶: ${ready}(${asked.join(' ')})`); }
}, 100_000);
