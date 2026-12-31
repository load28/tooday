import type { Task, TaskScope } from '@tooday/shared';
import type { TaskStore } from '#bff/modules/task/ports';

type TaskReads = Pick<TaskStore, 'listRange' | 'listByProject' | 'findById'>;

export async function tasksInScope(reads: TaskReads, { userId, scope }: { userId: string; scope: TaskScope }): Promise<Task[]> {
  switch (scope.kind) {
    case 'range':
      return reads.listRange({ userId, from: scope.from, to: scope.to });
    case 'project':
      return reads.listByProject({ userId, projectId: scope.projectId });
    case 'task': {
      const task = await reads.findById({ userId, id: scope.id });
      return task ? [task] : [];
    }
    case 'projects':
      return [];
  }
}
