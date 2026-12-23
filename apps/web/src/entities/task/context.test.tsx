// @vitest-environment jsdom
import { onlineManager } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskServerCacheProvider, useTaskAction } from '@/entities/task/context';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache, type TaskServerCache } from '@/entities/task/server-cache';
import type { CommandInput } from '@/shared/command-mutation';

type Commands = TaskServerCache['commands'];
type CommandName = keyof Commands;

const { id: taskId, version: _version, ...draft } = task;
const inputs: { [K in CommandName]: CommandInput<Commands[K]> } = {
  renameTask: { taskId, title: '새 제목' },
  setTaskStatus: { taskId, status: 'done' },
  moveTaskToDate: { taskId, date: '2026-09-17' },
  moveTaskToProject: { taskId, projectId: null },
  rescheduleTask: { taskId, startAt: '10:00', durationMin: 60 },
  createTask: { ...draft, id: 't2' },
  createProject: { id: 'p2', name: '새 프로젝트', color: 'mint' },
  deleteTask: { taskId },
};
const names = Object.keys(inputs) as CommandName[];
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const caches: TaskServerCache[] = [];

async function setup<K extends CommandName>(name: K) {
  const { transport, send } = createOnlineOnlyTransport();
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
