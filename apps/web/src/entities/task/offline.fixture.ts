import { onlineManager } from '@tanstack/react-query';
import type { Project, Task } from '@tooday/shared';
import { vi } from 'vitest';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import type { TaskTransport } from '@/entities/task/ports';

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
export const project: Project = { id: 'p1', name: '앱', color: 'blue' };

export function createOnlineOnlyTransport() {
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
  return { transport, send };
}
