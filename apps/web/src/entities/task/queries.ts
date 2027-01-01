import type { Collection, InitialQueryBuilder } from '@tanstack/react-db';
import type { Task } from '@tooday/shared';
import { type QueriedScope, scopeWhere } from '@/entities/task/scope';

export function taskQuery(data: { tasks: Collection<Task, string> }, scope: QueriedScope) {
  return (q: InitialQueryBuilder) =>
    q
      .from({ task: data.tasks })
      .orderBy(({ task }) => task.date)
      .orderBy(({ task }) => task.startAt)
      .where(({ task }) => scopeWhere(task, scope));
}
