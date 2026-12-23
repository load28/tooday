// @vitest-environment jsdom
import { onlineManager } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { Project, Task } from '@tooday/shared';
import type { PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskServerCacheProvider, useTaskAction } from '@/entities/task/context';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import type { TaskTransport } from '@/entities/task/ports';
import { createTaskServerCache, type TaskServerCache } from '@/entities/task/server-cache';
import type { CommandInput } from '@/shared/command-mutation';

type Commands = TaskServerCache['commands'];
type CommandName = keyof Commands;

const task: Task = {
  id: 't1',
  projectId: 'p1',
  title: '회의',
  date: '2026-09-16',
  startAt: '09:00',
  durationMin: 30,
  status: 'todo',
  version: 1,
};
const project: Project = { id: 'p1', name: '앱', color: 'blue' };
const { id: taskId, version: _version, ...draft } = task;
const inputs: { [K in CommandName]: CommandInput<Commands[K]> } = {
  renameTask: { taskId, title: '새 제목' },
  setTaskStatus: { taskId, status: 'done' },
  moveTaskToDate: { taskId, date: '2026-09-17' },
  moveTaskToProject: { taskId, projectId: null },
  rescheduleTask: { taskId, startAt: '10:00', durationMin: 60 },
  createTask: draft,
  createProject: { name: '새 프로젝트', color: 'mint' },
  deleteTask: { taskId },
};
const names = Object.keys(inputs) as CommandName[];
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const caches: TaskServerCache[] = [];

async function setup<K extends CommandName>(name: K) {
  const send = vi.fn(async () => {
    if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
  });
  const transport: TaskTransport = {
    snapshot: async () => ({ tasks: [task], projects: [project], cursor: 1 }),
    changes: async () => ({ tasks: [], projects: [], cursor: 1, hasMore: false }),
    update: async ({ patch }) => {
      await send();
      return { task: { ...task, ...patch, version: 2 } };
    },
    create: async (input) => {
      await send();
      return { task: { ...task, ...input, id: 't2' } };
    },
    remove: async (id) => {
      await send();
      return { id };
    },
    createProject: async (input) => {
      await send();
      return { project: { ...input, id: 'p2' }, syncSeq: 2 };
    },
    subscribe: () => () => {},
    summaries: async () => ({ projects: [] }),
    insights: async () => EMPTY_INSIGHTS,
  };
  const cache = createTaskServerCache('u1', transport, { realtime: false });
  caches.push(cache);
  await cache.preload({ kind: 'task', id: taskId });
  const wrapper = ({ children }: PropsWithChildren) => (
    <TaskServerCacheProvider cache={cache}>{children}</TaskServerCacheProvider>
  );
  const { result } = renderHook(() => useTaskAction(name), { wrapper });
  return { cache, send, result, run: () => act(() => result.current.mutate(inputs[name])) };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(async () => {
  cleanup();
  onlineManager.setOnline(true);
  await Promise.all(caches.splice(0).map((cache) => cache.dispose()));
  vi.useRealTimers();
});

describe('오프라인에서 누른 업무 명령 (T273)', () => {
  it.each(names)(
    '%s: 멈추지 않고 실패로 끝나 원래 값으로 돌아가고, 온라인이 돼도 저절로 나가지 않으며, 다시 누르면 간다',
    async (name) => {
      const { cache, send, result, run } = await setup(name);
      onlineManager.setOnline(false);
      run();
      await advance(100);
      expect(result.current.status).toBe('error');
      expect(result.current.isPaused).toBe(false);
      expect(send).toHaveBeenCalledTimes(1);
      expect([...cache.tasks.values()]).toEqual([expect.objectContaining(task)]);
      expect([...cache.projects.values()]).toEqual([expect.objectContaining(project)]);

      act(() => onlineManager.setOnline(true));
      await advance(60_000);
      expect(send).toHaveBeenCalledTimes(1);
      expect(result.current.status).toBe('error');

      run();
      await advance(100);
      expect(result.current.status).toBe('success');
      expect(send).toHaveBeenCalledTimes(2);
    },
  );
});
