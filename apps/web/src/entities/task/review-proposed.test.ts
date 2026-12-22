import type { Project, SyncChangesResponse, Task, TaskChange, TaskScope } from '@tooday/shared';
import { describe, expect, it } from 'vitest';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import type { TaskTransport } from '@/entities/task/ports';
import { matchesScope } from '@/entities/task/scope';
import { createTaskServerCache as createNew } from '@/entities/task/server-cache';
import { createTaskServerCache as createOld } from '@/entities/task/server-cache-old';

const task: Task = { id: 't1', projectId: 'p1', title: '회의', date: '2026-09-16', startAt: '09:00', durationMin: 30, status: 'todo', version: 1 };
const project: Project = { id: 'p1', name: '앱', color: 'blue' };
const week: TaskScope = { kind: 'range', from: '2026-09-14', to: '2026-09-20' };

function server() {
  let cursor = 10;
  let row: TaskChange = { ...task, syncSeq: 10, deleted: false };
  const value = (): Task => {
    const { syncSeq: _s, deleted: _d, ...rest } = row;
    return rest;
  };
  const change = (patch: Partial<Task>) => {
    row = { ...row, ...patch, version: row.version + 1, syncSeq: ++cursor };
  };
  const transport: TaskTransport = {
    snapshot: async (scope) => ({ tasks: matchesScope(value(), scope) ? [value()] : [], projects: [project], cursor }),
    changes: async ({ cursor: since }): Promise<SyncChangesResponse> => ({ tasks: row.syncSeq > since ? [row] : [], projects: [], cursor, hasMore: false }),
    update: async ({ patch }) => {
      change(patch as Partial<Task>);
      return { task: value() };
    },
    create: async () => ({ task: value() }),
    createProject: async () => ({ project, syncSeq: cursor }),
    remove: async (id) => ({ id }),
    subscribe: () => () => {},
    summaries: async () => ({ projects: [] }),
    insights: async () => EMPTY_INSIGHTS,
  };
  return { transport, change };
}
const initial = { userId: 'u1', cursor: 10, tasks: [task], projects: [project], scopes: [{ kind: 'projects' } as const, week] };

describe.each([
  { code: 'OLD', create: createOld as unknown as typeof createNew },
  { code: 'NEW', create: createNew },
])('$code', ({ create }) => {
  it.each(['스냅샷', '델타', '초기 데이터'])('R2 %s로 받은 업무도 version으로 비교해 내 수정의 응답을 반영한다', async (source) => {
    const remote = server();
    const data = create('u1', remote.transport, { realtime: false, ...(source === '초기 데이터' ? { initial } : {}) });
    await data.preload(week);
    if (source === '델타') {
      remote.change({ title: '다른 기기의 제목' });
      await data.pull();
    }
    await data.commands.renameTask({ taskId: 't1', title: '내 제목' });
    expect(data.tasks.get('t1')?.title).toBe('내 제목');
    await data.dispose();
  });

  it('S1 초기 데이터로 시작한 원본을 정리하고 다시 열면 서버의 지금 행만 보인다', async () => {
    const remote = server();
    const data = create('u1', remote.transport, { realtime: false, initial });
    await data.preload(week);
    await Promise.all([data.taskView(week).cleanup(), data.projectView().cleanup()]);
    await Promise.all([data.tasks.cleanup(), data.projects.cleanup()]);
    remote.transport.snapshot = async () => ({ tasks: [], projects: [], cursor: 12 });
    await data.preload(week);
    expect([...data.tasks.keys()]).toEqual([]);
    expect([...data.projects.keys()]).toEqual([]);
    await data.dispose();
  });
});
