import { collectionOptions, DbClient, type LoadSubsetOptions, liveQueryCollectionOptions } from '@tanstack/react-db';
import {
  type Project,
  type ProjectChange,
  projectSchema,
  projectSummarySchema,
  SYNC_CHANGES_LIMIT_MAX,
  type SyncChangesResponse,
  type Task,
  type TaskChange,
  type TaskRangeResponse,
  type TaskScope,
  taskSchema,
  taskScopeSchema,
} from '@tooday/shared';
import * as v from 'valibot';
import { createTaskAggregates } from '@/entities/task/aggregates';
import { createChangeFeed } from '@/entities/task/change-feed';
import { createTaskCommands } from '@/entities/task/commands';
import { createHeldScopes, type ScopeHold } from '@/entities/task/held-scopes';
import { openCollection } from '@/entities/task/open-collection';
import { SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import { taskQuery } from '@/entities/task/queries';
import { matchesAny, scopeFromSubset, scopeKey } from '@/entities/task/scope';
import { createSyncedRows, type Stamped, type StampedId } from '@/entities/task/synced-rows';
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

interface ScopesAnswer {
  snapshots: readonly TaskRangeResponse[];
  gone: { tasks: StampedId[]; projects: StampedId[] };
}

function missingFrom(answered: readonly { id: string }[], held: readonly StampedId[]): StampedId[] {
  const ids = new Set(answered.map(({ id }) => id));
  return held.filter(({ id }) => !ids.has(id));
}

const earliestCursor = ({ snapshots }: ScopesAnswer): number => Math.min(...snapshots.map((snapshot) => snapshot.cursor));

const byVersion = (task: Task): Stamped<Task> => ({ row: task, stamp: task.version });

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
    untilCursor: () => openCollection(projects),
    signal: abort.signal,
    gcTime,
    initialSummaries: options.initial?.summaries,
  });
  const holds = new WeakMap<LoadSubsetOptions, ScopeHold>();
  const taskRows = createSyncedRows<Task>();
  const projectRows = createSyncedRows<Project>();
  let cursor = options.initial?.cursor ?? null;
  let projectSeed = options.initial?.cursor !== null ? options.initial?.projects : undefined;
  let taskSeed = options.initial?.tasks;
  let sourceCount = 0;
  let reads: Promise<unknown> = Promise.resolve();
  const acting = new Set<{ id: string }>();
  const feed = createChangeFeed({
    canPull: () => !abort.signal.aborted && cursor !== null && sourceCount > 0,
    subscribe: (onSignal) => transport.subscribe(onSignal),
    readPage: readChangePage,
    runPull: (readPages) => read(() => readPages().finally(aggregates.refreshIfOutdated)),
  });
  const scopes = createHeldScopes(
    { gcTime, signal: abort.signal, read, fetch: (scope) => fetchScopes([scope]), install: installScopes, onExpire: prune },
    options.initial?.scopes,
  );

  const assertActive = () => {
    if (abort.signal.aborted) throw new DOMException('인증 세션이 종료되었습니다.', 'AbortError');
  };

  // 초기 범위와 델타 읽기를 직렬화해 늦은 초기 응답이 전역 커서를 건너뛰게 하지 않는다.
  function read<T>(operation: () => Promise<T>): Promise<T> {
    const next = reads.then(() => {
      assertActive();
      return operation();
    });
    reads = next.catch(() => {});
    return next;
  }

  const isActing = (id: string): boolean => [...acting].some((action) => action.id === id);

  async function applyTaskChanges(changes: readonly TaskChange[]): Promise<void> {
    await taskRows.remove(changes.filter((change) => change.deleted).map(({ id, version }) => ({ id, stamp: version })));
    await taskRows.apply(
      changes
        .filter((change) => !change.deleted && (taskRows.has(change.id) || isActing(change.id) || scopes.covers(change)))
        .map(({ syncSeq: _seq, deleted: _deleted, ...task }) => byVersion(task)),
    );
  }

  async function applyProjectChanges(changes: readonly ProjectChange[]): Promise<void> {
    await projectRows.remove(changes.filter((change) => change.deleted).map(({ id, syncSeq }) => ({ id, stamp: syncSeq })));
    await projectRows.apply(
      changes
        .filter((change) => !change.deleted)
        .map(({ syncSeq, deleted: _deleted, ...project }) => ({ row: project, stamp: syncSeq })),
    );
  }

  async function applyAnswer({ gone, snapshots }: ScopesAnswer): Promise<void> {
    await taskRows.forget(gone.tasks);
    await projectRows.forget(gone.projects);
    for (const snapshot of snapshots) {
      await taskRows.apply(snapshot.tasks.map(byVersion));
      await projectRows.apply(snapshot.projects.map((project) => ({ row: project, stamp: snapshot.cursor })));
    }
  }

  // 초기 스냅샷과 SSE 연결 사이의 변경도 연결할 때 회수한다.
  function connect() {
    if (options.realtime !== false) feed.connect();
  }

  function releaseSource() {
    sourceCount--;
    if (sourceCount === 0) feed.disconnect();
  }

  async function readChangePage(): Promise<{ hasMore: boolean }> {
    let delta: SyncChangesResponse;
    try {
      delta = await transport.changes({ cursor: cursor ?? 0, limit: SYNC_CHANGES_LIMIT_MAX }, abort.signal);
    } catch (error) {
      if (!(error instanceof SyncCursorExpiredError)) throw error;
      // 서버가 tombstone을 정리해 델타로는 삭제를 받을 수 없다 — 스냅샷으로 다시 맞춘 뒤 새 커서로 한 번 더 당긴다
      await resync();
      return { hasMore: true };
    }
    assertActive();
    aggregates.noteDelta(delta);
    await applyTaskChanges(delta.tasks);
    await applyProjectChanges(delta.projects);
    // 양쪽 컬렉션의 적용이 끝나기 전에는 커서를 전진시키지 않는다.
    cursor = delta.cursor;
    return { hasMore: delta.hasMore };
  }

  /**
   * 커서 만료(T052 C) 복구 — 첫 로드 경로(snapshot)를 재사용해 프로젝트와 받아 둔 범위를 모두 다시 받는다.
   * 커서는 가장 이른 스냅샷의 것으로 — 그 뒤 변경은 델타가 다시 준다.
   */
  async function resync(): Promise<void> {
    const taskScopes = scopes.loaded().filter((scope) => scope.kind !== 'projects');
    const answer = await fetchScopes([{ kind: 'projects' }, ...taskScopes]);
    await applyAnswer(answer);
    cursor = earliestCursor(answer);
    aggregates.invalidate();
  }

  /**
   * 받은 스냅샷은 물은 범위의 전부다. 묻기 전부터 있던 행이 어느 스냅샷에도 없으면 서버에서 지워졌거나 범위를 벗어난 것이므로
   * 원본에서 뺀다(삭제 표식은 남기지 않아 나중에 다른 범위로 다시 들어오면 받아들인다). 묻지 않은 범위가 이미 받아 둔 행은
   * 그 범위에 남아 있을 수 있으므로 빼지 않고 델타에 맡긴다.
   */
  async function fetchScopes(asked: readonly TaskScope[]): Promise<ScopesAnswer> {
    const others = scopes.loaded().filter((scope) => !asked.includes(scope));
    const held = {
      tasks: taskRows.refs((task) => matchesAny(task, asked) && !matchesAny(task, others)),
      projects: projectRows.refs(),
    };
    const snapshots: TaskRangeResponse[] = [];
    for (const scope of asked) {
      snapshots.push(await transport.snapshot(scope, abort.signal));
      assertActive();
    }
    const answered = {
      tasks: snapshots.flatMap((snapshot) => snapshot.tasks),
      projects: snapshots.flatMap((snapshot) => snapshot.projects),
    };
    return {
      snapshots,
      gone: { tasks: missingFrom(answered.tasks, held.tasks), projects: missingFrom(answered.projects, held.projects) },
    };
  }

  async function installScopes(answer: ScopesAnswer): Promise<void> {
    await applyAnswer(answer);
    // 새 범위의 커서로 기존 범위의 미수신 변경을 건너뛰지 않는다.
    cursor ??= earliestCursor(answer);
    connect();
  }

  function prune() {
    if (acting.size > 0) return;
    // 범위 해제는 서버 삭제가 아니다. 재조회에서 같은 버전도 다시 들어올 수 있다.
    void taskRows.forget(taskRows.refs((task) => !scopes.covers(task))).catch(() => {});
  }

  const tasks = db.collection(
    collectionOptions({
      id: `tasks:${userId}`,
      schema: taskSchema,
      getKey: (task) => task.id,
      gcTime,
      syncMode: 'on-demand',
      sync: {
        sync(params) {
          taskRows.attach(params, taskSeed?.map(byVersion));
          taskSeed = undefined;
          sourceCount++;
          params.markReady();
          connect();
          return {
            loadSubset(subset) {
              const hold = scopes.hold(scopeFromSubset(subset));
              holds.set(subset, hold);
              return hold.ready;
            },
            unloadSubset(subset) {
              holds.get(subset)?.release();
              holds.delete(subset);
            },
            cleanup() {
              taskRows.detach();
              scopes.clear();
              releaseSource();
            },
          };
        },
      },
    }),
  );

  const projects = db.collection(
    collectionOptions({
      id: `projects:${userId}`,
      schema: projectSchema,
      getKey: (project) => project.id,
      gcTime,
      sync: {
        sync(params) {
          let active = true;
          projectRows.attach(
            params,
            projectSeed?.map((project) => ({ row: project, stamp: cursor ?? 0 })),
          );
          sourceCount++;
          if (projectSeed) {
            projectSeed = undefined;
            params.markReady();
            connect();
          } else {
            void read(async () => {
              const answer = await fetchScopes([{ kind: 'projects' }]);
              if (!active) return;
              await installScopes(answer);
              params.markReady();
            }).catch((error: unknown) => {
              if (active) params.fail(error);
            });
          }
          return () => {
            active = false;
            projectRows.detach();
            releaseSource();
          };
        },
      },
    }),
  );

  // 원본뿐 아니라 파생 조회도 DbClient가 소유해야 SSR 종료·로그아웃 때
  // 파생 조회를 먼저 정리하고 원본을 정리할 수 있다.
  function taskView(scope: Exclude<TaskScope, { kind: 'projects' }>) {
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

  async function openProjects() {
    await openCollection(projects);
    await openCollection(projectView());
  }

  async function preload(scope: TaskScope) {
    assertActive();
    if (scope.kind === 'projects') {
      await openProjects();
      return;
    }
    await Promise.all([openCollection(taskView(scope)), openProjects()]);
  }

  // useLiveSuspenseQuery는 준비되지 않은 조회를 만나면 먼저 suspend한다. SSR 데이터로 채운 조회는
  // 첫 렌더 전에 준비해 서버 HTML과 브라우저 hydration이 같은 내용을 그리게 한다.
  if (options.initial) {
    if (projectSeed) void openCollection(projectView()).catch(() => {});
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
    async retain(id) {
      assertActive();
      const action = { id };
      // 진행 중인 액션은 페이지 언마운트·컬렉션 GC와 독립적으로 완료한다.
      const a = tasks.subscribeChanges(() => {});
      const b = projects.subscribeChanges(() => {});
      acting.add(action);
      try {
        await openCollection(projects);
      } catch (error) {
        a.unsubscribe();
        b.unsubscribe();
        acting.delete(action);
        throw error;
      }
      return () => {
        acting.delete(action);
        a.unsubscribe();
        b.unsubscribe();
        prune();
      };
    },
    confirmTask(task) {
      const applied = taskRows.apply([byVersion(task)]);
      aggregates.reportTask(task);
      return applied;
    },
    async confirmRemoval(id) {
      await taskRows.remove([{ id, stamp: Number.POSITIVE_INFINITY }]);
      aggregates.reportTask({ id, version: Number.POSITIVE_INFINITY });
    },
    // 프로젝트 생성은 낙관적으로 반영하지 않으므로 createProject는 응답 후 원본에 추가한다.
    confirmProject(project, syncSeq) {
      const applied = projectRows.apply([{ row: project, stamp: syncSeq }]);
      aggregates.reportProject({ id: project.id, syncSeq });
      return applied;
    },
  });

  return {
    userId,
    tasks,
    projects,
    commands,
    // 첫 로드 이후 델타 동기화 실패. DB 0.9는 ready 이후 오류 상태를 두면 쓰기가 막혀 컬렉션 밖에 둔다.
    syncError: feed.error,
    taskView,
    projectView,
    summaryView: aggregates.summaries.view,
    insights: aggregates.insights,
    reportedVersions: aggregates.reportedVersions,
    preloadSummaries: aggregates.summaries.preload,
    preload,
    pull: feed.pull,
    dehydrate(): TaskHydration {
      return {
        userId,
        cursor,
        summaries: aggregates.summaries.dehydrate(),
        tasks: [...tasks.values()].map((task) => parseOutput('task', taskSchema, task)),
        projects: [...projects.values()].map((project) => parseOutput('project', projectSchema, project)),
        scopes: scopes.loaded(),
      };
    },
    async dispose() {
      abort.abort();
      feed.disconnect();
      await db.cleanup();
      scopes.clear();
      aggregates.clear();
    },
  };
}

export type TaskServerCache = ReturnType<typeof createTaskServerCache>;
