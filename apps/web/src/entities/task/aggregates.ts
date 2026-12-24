import type { DbClient } from '@tanstack/react-db';
import { createAtom, type ReadonlyAtom } from '@tanstack/react-store';
import type { ProjectChange, ProjectSummary, SyncChangesResponse, Task } from '@tooday/shared';
import { createTaskInsights } from '@/entities/task/insights';
import type { TaskTransport } from '@/entities/task/ports';
import { createProjectSummaries } from '@/entities/task/summaries';

type TaskVersion = Pick<Task, 'id' | 'version'>;
type ProjectSeq = Pick<ProjectChange, 'id' | 'syncSeq'>;

interface TaskAggregatesSource {
  db: DbClient;
  userId: string;
  transport: Pick<TaskTransport, 'summaries' | 'insights'>;
  untilCursor(): Promise<void>;
  signal: AbortSignal;
  gcTime: number;
  initialSummaries?: ProjectSummary[];
}

export function createTaskAggregates({
  db,
  userId,
  transport,
  untilCursor,
  signal,
  gcTime,
  initialSummaries,
}: TaskAggregatesSource) {
  const summaries = createProjectSummaries(db, userId, transport, untilCursor, signal, gcTime, initialSummaries);
  // 패턴 인사이트도 서버가 계산한 집계다. 입력(today, days)별로 캐시하고 SSR에는 싣지 않는다.
  const insights = createTaskInsights(userId, transport, signal, gcTime);
  const reportedVersions = createAtom<ReadonlyMap<string, number>>(new Map());
  const reportedProjectSeqs = new Map<string, number>();
  let outdated = false;

  const isUnreportedTask = ({ id, version }: TaskVersion): boolean => version > (reportedVersions.get().get(id) ?? 0);
  const isUnreportedProject = ({ id, syncSeq }: ProjectSeq): boolean => syncSeq > (reportedProjectSeqs.get(id) ?? 0);

  function recordVersions(changes: readonly TaskVersion[]) {
    const unreported = changes.filter(isUnreportedTask);
    if (unreported.length === 0) return;
    reportedVersions.set((versions) => {
      const next = new Map(versions);
      for (const { id, version } of unreported) next.set(id, version);
      return next;
    });
  }

  function invalidate() {
    summaries.invalidate();
    insights.invalidate();
  }

  return {
    summaries: { view: summaries.view, preload: summaries.preload, dehydrate: summaries.dehydrate },
    insights,
    reportedVersions: reportedVersions as ReadonlyAtom<ReadonlyMap<string, number>>,
    invalidate,
    reportTask(change: TaskVersion) {
      recordVersions([change]);
      invalidate();
    },
    reportProject({ id, syncSeq }: ProjectSeq) {
      reportedProjectSeqs.set(id, syncSeq);
      invalidate();
    },
    noteDelta({ tasks, projects }: Pick<SyncChangesResponse, 'tasks' | 'projects'>) {
      outdated ||= projects.some(isUnreportedProject) || tasks.some(isUnreportedTask);
      recordVersions(tasks);
    },
    refreshIfOutdated() {
      if (!outdated) return;
      outdated = false;
      invalidate();
    },
    clear() {
      summaries.clear();
      insights.clear();
    },
  };
}

export type TaskAggregates = ReturnType<typeof createTaskAggregates>;
