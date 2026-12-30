import { createAtom, type ReadonlyAtom, useSelector } from '@tanstack/react-store';
import { useState } from 'react';

type Runs = ReadonlyMap<string, symbol>;

function withoutRun(runs: Runs, taskId: string): Runs {
  const next = new Map(runs);
  next.delete(taskId);
  return next;
}

export interface TaskRowActions {
  runs: ReadonlyAtom<Runs>;
  hasFailed: ReadonlyAtom<boolean>;
  run(taskId: string, action: () => Promise<unknown>): Promise<void>;
  dismissFailure(): void;
}

export function createTaskRowActions(): TaskRowActions {
  const runs = createAtom<Runs>(new Map());
  const hasFailed = createAtom(false);
  const dismissFailure = () => hasFailed.set(() => false);

  return {
    runs,
    hasFailed,
    dismissFailure,
    async run(taskId, action) {
      const thisRun = Symbol(taskId);
      const isLatest = () => runs.get().get(taskId) === thisRun;
      dismissFailure();
      runs.set((current) => new Map(current).set(taskId, thisRun));
      try {
        await action();
      } catch {
        if (isLatest()) hasFailed.set(() => true);
      } finally {
        if (isLatest()) runs.set((current) => withoutRun(current, taskId));
      }
    },
  };
}

export function useTaskRowActions() {
  const [{ runs, hasFailed, run, dismissFailure }] = useState(createTaskRowActions);
  const running = useSelector(runs);
  return { runningTaskIds: [...running.keys()], hasFailed: useSelector(hasFailed), run, dismissFailure };
}
