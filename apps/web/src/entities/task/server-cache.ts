import { collectionOptions, DbClient, liveQueryCollectionOptions } from '@tanstack/react-db';
import { projectSchema, projectSummarySchema, type TaskScope, taskSchema, taskScopeSchema } from '@tooday/shared';
import * as v from 'valibot';
import { createTaskAggregates } from '@/entities/task/aggregates';
import { createTaskCommands } from '@/entities/task/commands';
import { openCollection } from '@/entities/task/open-collection';
import type { TaskTransport } from '@/entities/task/ports';
import { taskQuery } from '@/entities/task/queries';
import { scopeKey } from '@/entities/task/scope';
import { createTaskSync } from '@/entities/task/task-sync';
import { parseOutput } from '@/shared/parse-output';

export const TASK_GC_MS = 5 * 60_000;

/** 서버 렌더의 원본 데이터만 전달한다. 액션·Store·연결은 직렬화하지 않는다. */
export const taskHydrationSchema = v.object({
  userId: v.string(),
  cursor: v.nullable(v.number()),
  tasks: v.array(taskSchema),
  projects: v.array(projectSchema),
  scopes: v.array(taskScopeSchema),
  summaries: v.optional(v.array(projectSummarySchema)),
});
export type TaskHydration = v.InferOutput<typeof taskHydrationSchema>;

type TaskViewScope = Exclude<TaskScope, { kind: 'projects' }>;

export function createTaskServerCache(
  userId: string,
  transport: TaskTransport,
  options: { gcTime?: number; initial?: TaskHydration; realtime?: boolean } = {},
) {
  const gcTime = options.gcTime ?? TASK_GC_MS;
  const db = new DbClient();
  const abort = new AbortController();
  const aggregates = createTaskAggregates({
    db,
    userId,
    transport,
    untilCursor: openProjectSource,
    signal: abort.signal,
    gcTime,
    initialSummaries: options.initial?.summaries,
  });
  const sync = createTaskSync({
    transport,
    signal: abort.signal,
    gcTime,
    realtime: options.realtime !== false,
    initial: options.initial,
    aggregates,
  });

  const tasks = db.collection(
    collectionOptions({
      id: `tasks:${userId}`,
      schema: taskSchema,
      getKey: (task) => task.id,
      gcTime,
      syncMode: 'on-demand',
      sync: sync.taskSource,
    }),
  );

  const projects = db.collection(
    collectionOptions({
      id: `projects:${userId}`,
      schema: projectSchema,
      getKey: (project) => project.id,
      gcTime,
      sync: sync.projectSource,
    }),
  );

  // 원본뿐 아니라 파생 조회도 DbClient가 소유해야 SSR 종료·로그아웃 때
  // 파생 조회를 먼저 정리하고 원본을 정리할 수 있다.
  function taskView(scope: TaskViewScope) {
    return db.collection(
      collectionOptions(`task-view:${userId}:${scopeKey(scope)}`, () =>
        liveQueryCollectionOptions({ id: `task-view:${userId}:${scopeKey(scope)}`, query: taskQuery({ tasks }, scope), gcTime }),
      ),
    );
  }
  function projectView() {
    return db.collection(
      collectionOptions(`project-view:${userId}`, () =>
        liveQueryCollectionOptions({ id: `project-view:${userId}`, query: (q) => q.from({ project: projects }), gcTime }),
      ),
    );
  }

  function openProjectSource(): Promise<void> {
    const opened = openCollection(projects);
    sync.askProjectsNow();
    return opened;
  }

  async function openProjects() {
    await openProjectSource();
    await openCollection(projectView());
  }

  function openTasksCarryingProjects(scope: TaskViewScope): Promise<void> {
    void openCollection(projects).catch(() => {});
    const opened = openCollection(taskView(scope));
    sync.projectsCarriedBy(opened);
    return opened;
  }

  async function preload(scope: TaskScope) {
    sync.assertActive();
    if (scope.kind !== 'projects') await openTasksCarryingProjects(scope);
    await openProjects();
  }

  // useLiveSuspenseQuery는 준비되지 않은 조회를 만나면 먼저 suspend한다. SSR 데이터로 채운 조회는
  // 첫 렌더 전에 준비해 서버 HTML과 브라우저 hydration이 같은 내용을 그리게 한다.
  if (options.initial) {
    if (options.initial.cursor !== null) void openCollection(projectView()).catch(() => {});
    for (const scope of options.initial.scopes) {
      if (scope.kind !== 'projects') void openCollection(taskView(scope)).catch(() => {});
    }
  }

  const commands = createTaskCommands({
    db,
    tasks,
    projects,
    transport,
    signal: abort.signal,
    whileActing: (id, work) =>
      sync.whileActing(id, async (action) => {
        // 진행 중인 액션은 페이지 언마운트·컬렉션 GC와 독립적으로 완료한다.
        const kept = [tasks.subscribeChanges(() => {}), projects.subscribeChanges(() => {})];
        try {
          await openProjectSource();
          return await work(action);
        } finally {
          for (const subscription of kept) subscription.unsubscribe();
        }
      }),
    confirmTask: sync.confirmTask,
    confirmSave: sync.confirmSave,
    showSaved: sync.showSaved,
    confirmRemoval: sync.confirmRemoval,
    confirmProject: sync.confirmProject,
  });

  return {
    userId,
    tasks,
    projects,
    commands,
    syncError: sync.error,
    taskView,
    projectView,
    summaryView: aggregates.summaries.view,
    insights: aggregates.insights,
    reportedVersions: aggregates.reportedVersions,
    preloadSummaries: aggregates.summaries.preload,
    preload,
    pull: sync.pull,
    dehydrate(): TaskHydration {
      const { cursor, scopes } = sync.state();
      return {
        userId,
        cursor,
        summaries: aggregates.summaries.dehydrate(),
        tasks: [...tasks.values()].map((task) => parseOutput('task', taskSchema, task)),
        projects: [...projects.values()].map((project) => parseOutput('project', projectSchema, project)),
        scopes,
      };
    },
    async dispose() {
      abort.abort();
      sync.disconnect();
      await db.cleanup();
      sync.clearScopes();
      aggregates.clear();
    },
  };
}

export type TaskServerCache = ReturnType<typeof createTaskServerCache>;
