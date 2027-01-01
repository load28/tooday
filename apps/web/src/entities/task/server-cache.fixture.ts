import type { Project, Task, TaskChange, TaskScope } from '@tooday/shared';
import { afterEach, vi } from 'vitest';
import type { TaskHydration } from '@/entities/task/hydration';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import type { TaskTransport } from '@/entities/task/ports';
import { matchesScope } from '@/entities/task/scope';
import { createTaskServerCache, type TaskServerCache } from '@/entities/task/server-cache';

export const task: Task = {
  id: 't1',
  projectId: 'p1',
  title: '회의',
  date: '2026-09-16',
  startAt: '09:00',
  durationMin: 30,
  status: 'todo',
  version: 1,
};
export const overdue: Task = { ...task, id: 'old', title: '밀린 일', date: '2026-08-01', version: 1 };
export const project: Project = { id: 'p1', name: '앱', color: 'blue' };
export const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const satisfies TaskScope;
export const seed: TaskHydration = {
  userId: 'u1',
  cursor: 10,
  tasks: [task],
  projects: [project],
  scopes: [{ kind: 'projects' }, week],
};
const resources: TaskServerCache[] = [];

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

export function server(initialCursor = 1) {
  let cursor = initialCursor;
  const rows = new Map<string, TaskChange>([[task.id, { ...task, syncSeq: cursor, deleted: false }]]);
  const close = vi.fn();
  const transport: TaskTransport = {
    snapshot: vi.fn(async (scope) => ({
      tasks: [...rows.values()]
        .filter((row) => !row.deleted && matchesScope(row, scope))
        .map(({ syncSeq: _s, deleted: _d, ...row }) => row),
      projects: [project],
      cursor,
    })),
    changes: vi.fn(async ({ cursor: since }) => ({
      tasks: [...rows.values()].filter((row) => row.syncSeq > since),
      projects: [],
      cursor,
      hasMore: false,
    })),
    update: vi.fn(async ({ id, patch }) => {
      const row = rows.get(id);
      if (!row) throw new Error('not found');
      const updated = { ...row, ...patch, version: row.version + 1, syncSeq: ++cursor };
      rows.set(id, updated);
      const { syncSeq: _s, deleted: _d, ...value } = updated;
      return { task: value };
    }),
    create: vi.fn(async (input) => ({ task: { ...task, ...input, id: 'new' } })),
    createProject: vi.fn(async (input) => ({ project: { ...input, id: 'new-project' }, syncSeq: ++cursor })),
    remove: vi.fn(async (id) => {
      const row = rows.get(id);
      if (row) rows.set(id, { ...row, deleted: true, version: row.version + 1, syncSeq: ++cursor });
      return { id };
    }),
    subscribe: vi.fn((onSignal: () => void) => {
      let open = true;
      queueMicrotask(() => {
        if (open) onSignal();
      });
      return () => {
        open = false;
        close();
      };
    }),
    summaries: vi.fn(async () => ({ projects: [] })),
    insights: vi.fn(async () => EMPTY_INSIGHTS),
  };
  return {
    transport,
    close,
    rows,
    change(patch: Partial<Task>, deleted = false) {
      const row = rows.get(task.id);
      if (!row) throw new Error('missing fixture');
      rows.set(task.id, { ...row, ...patch, deleted, version: row.version + 1, syncSeq: ++cursor });
    },
  };
}

export function make(transport: TaskTransport, options: Parameters<typeof createTaskServerCache>[2] = {}) {
  const data = createTaskServerCache('u1', transport, { realtime: false, ...options });
  resources.push(data);
  return data;
}

export async function closeSources(data: TaskServerCache) {
  await Promise.all([data.taskView(week).cleanup(), data.projectView().cleanup()]);
  await Promise.all([data.tasks.cleanup(), data.projects.cleanup()]);
}

afterEach(async () => {
  await Promise.all(resources.splice(0).map((data) => data.dispose()));
  vi.useRealTimers();
  vi.restoreAllMocks();
});
