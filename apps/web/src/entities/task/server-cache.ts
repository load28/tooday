import {
  collectionOptions,
  DbClient,
  type LoadSubsetOptions,
  liveQueryCollectionOptions,
  type SyncConfig,
} from '@tanstack/react-db';
import { createAtom, type ReadonlyAtom } from '@tanstack/react-store';
import {
  type Project,
  type ProjectChange,
  projectSchema,
  projectSummarySchema,
  SYNC_CHANGES_LIMIT_MAX,
  type Task,
  type TaskChange,
  type TaskRangeResponse,
  type TaskScope,
  taskSchema,
  taskScopeSchema,
} from '@tooday/shared';
import * as v from 'valibot';
import { createTaskCommands } from '@/entities/task/commands';
import { createTaskInsights } from '@/entities/task/insights';
import { SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import { taskQuery } from '@/entities/task/queries';
import { matchesScope, scopeFromSubset, scopeKey } from '@/entities/task/scope';
import { createProjectSummaries } from '@/entities/task/summaries';
import { type Backoff, fullJitterDelayMs } from '@/shared/backoff';
import { parseOutput } from '@/shared/parse-output';

export const TASK_GC_MS = 5 * 60_000;
const PULL_RETRY_BACKOFF: Backoff = { baseMs: 3000, capMs: 30_000 };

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
type Sink<T extends object> = Parameters<SyncConfig<T, string>['sync']>[0];
type ScopeEntry = {
  scope: TaskScope;
  refs: number;
  loaded: boolean;
  pending?: Promise<void>;
  timer?: ReturnType<typeof setTimeout>;
};

export function createTaskServerCache(
  userId: string,
  transport: TaskTransport,
  options: { gcTime?: number; initial?: TaskHydration; realtime?: boolean } = {},
) {
  const gcTime = options.gcTime ?? TASK_GC_MS;
  const db = new DbClient();
  const abort = new AbortController();
  const summaries = createProjectSummaries(
    db,
    userId,
    transport,
    () => projects.preload(),
    abort.signal,
    gcTime,
    options.initial?.summaries,
  );
  // 패턴 인사이트도 서버가 계산한 집계다. 입력(today, days)별로 캐시하고 SSR에는 싣지 않는다.
  const insights = createTaskInsights(userId, transport, abort.signal, gcTime);
  const invalidateAggregates = () => {
    summaries.invalidate();
    insights.invalidate();
  };
  const scopes = new Map<string, ScopeEntry>();
  const acquisitions = new WeakMap<LoadSubsetOptions, ScopeEntry>();
  const versions = new Map<string, number>();
  const reportedVersions = new Map<string, number>();
  const reportedProjectSeqs = new Map<string, number>();
  const taskKeys = new Set<string>();
  const projectKeys = new Set<string>();
  const projectSeqs = new Map<string, number>();
  let taskSink: Sink<Task> | undefined;
  let projectSink: Sink<Project> | undefined;
  let cursor = options.initial?.cursor ?? null;
  let projectSeed = options.initial?.cursor !== null ? options.initial?.projects : undefined;
  let taskSeed = options.initial?.tasks;
  let sourceCount = 0;
  let stopStream: (() => void) | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retryAttempts = 0;
  let pullPending = false;
  let pulling: Promise<void> | undefined;
  let reads: Promise<unknown> = Promise.resolve();
  let pendingActions = 0;
  // 첫 로드 이후 델타 동기화 실패. DB 0.9는 ready 이후 오류 상태를 두면 쓰기가 막혀 컬렉션 밖에 둔다.
  const syncError = createAtom<unknown>(null);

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

  function isUnreported({ id, version }: { id: string; version: number }): boolean {
    return version > (reportedVersions.get(id) ?? 0);
  }

  function isUnreportedProject({ id, syncSeq }: ProjectChange): boolean {
    return syncSeq > (reportedProjectSeqs.get(id) ?? 0);
  }

  function report({ id, version }: { id: string; version: number }) {
    reportedVersions.set(id, version);
    invalidateAggregates();
  }

  async function applyTasks(rows: Task[]): Promise<void> {
    if (!taskSink || rows.length === 0) return;
    const accepted = rows.filter((task) => task.version > (versions.get(task.id) ?? 0));
    if (accepted.length === 0) return;
    taskSink.begin();
    for (const task of accepted) {
      taskSink.write({ type: taskKeys.has(task.id) ? 'update' : 'insert', value: task });
      versions.set(task.id, task.version);
      taskKeys.add(task.id);
    }
    await taskSink.commit();
  }

  async function applyProjects(rows: Project[], seq: number): Promise<void> {
    if (!projectSink || rows.length === 0) return;
    const accepted = rows.filter((project) => seq >= (projectSeqs.get(project.id) ?? -1));
    if (accepted.length === 0) return;
    projectSink.begin();
    for (const project of accepted) {
      projectSink.write({ type: projectKeys.has(project.id) ? 'update' : 'insert', value: project });
      projectSeqs.set(project.id, seq);
      projectKeys.add(project.id);
    }
    await projectSink.commit();
  }

  async function removeTasks(refs: readonly { id: string; version: number }[]): Promise<void> {
    if (!taskSink) return;
    const newer = refs.filter(({ id, version }) => version > (versions.get(id) ?? 0));
    for (const { id, version } of newer) versions.set(id, version); // tombstone도 기억해 늦은 스냅샷의 부활을 막는다.
    const present = newer.filter(({ id }) => taskKeys.has(id));
    if (present.length === 0) return;
    taskSink.begin();
    for (const { id } of present) {
      taskKeys.delete(id);
      taskSink.write({ type: 'delete', key: id });
    }
    await taskSink.commit();
  }

  async function removeProjects(refs: readonly { id: string }[], seq: number): Promise<void> {
    if (!projectSink) return;
    const newer = refs.filter(({ id }) => seq >= (projectSeqs.get(id) ?? -1));
    for (const { id } of newer) projectSeqs.set(id, seq);
    const present = newer.filter(({ id }) => projectKeys.has(id));
    if (present.length === 0) return;
    projectSink.begin();
    for (const { id } of present) {
      projectKeys.delete(id);
      projectSink.write({ type: 'delete', key: id });
    }
    await projectSink.commit();
  }

  function wanted(task: Task): boolean {
    return [...scopes.values()].some((entry) => matchesScope(task, entry.scope));
  }

  async function applyTaskChanges(changes: readonly TaskChange[]): Promise<void> {
    await removeTasks(changes.filter((change) => change.deleted));
    await applyTasks(
      changes
        .filter((change) => !change.deleted && (taskKeys.has(change.id) || wanted(change)))
        .map(({ syncSeq: _seq, deleted: _deleted, ...task }) => task),
    );
  }

  async function applyProjectChanges(changes: readonly ProjectChange[], seq: number): Promise<void> {
    const removed = changes.filter((change) => change.deleted);
    const live = changes.filter((change) => !change.deleted).map(({ syncSeq: _seq, deleted: _deleted, ...project }) => project);
    await removeProjects(removed, seq);
    await applyProjects(live, seq);
  }

  function connect() {
    if (options.realtime === false || abort.signal.aborted || sourceCount === 0 || cursor === null || stopStream) return;
    stopStream = transport.subscribe(() => {
      void pull().catch(scheduleRetry);
    });
    void pull().catch(scheduleRetry); // 초기 스냅샷과 SSE 연결 사이의 변경도 회수한다.
  }

  function scheduleRetry(error: unknown) {
    if (abort.signal.aborted || sourceCount === 0) return;
    syncError.set(() => error);
    if (retryTimer) return;
    const delayMs = fullJitterDelayMs(retryAttempts, PULL_RETRY_BACKOFF);
    retryAttempts += 1;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      void pull().catch(scheduleRetry);
    }, delayMs);
  }

  function resetRetry() {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    retryAttempts = 0;
  }

  function stopIfIdle() {
    if (sourceCount > 0) return;
    stopStream?.();
    stopStream = undefined;
    resetRetry();
    syncError.set(() => null);
  }

  function pull(): Promise<void> {
    if (abort.signal.aborted || cursor === null || sourceCount === 0) return Promise.resolve();
    pullPending = true;
    if (pulling) return pulling;
    pulling = read(async () => {
      let changed = false;
      try {
        do {
          pullPending = false;
          let delta: Awaited<ReturnType<TaskTransport['changes']>>;
          try {
            delta = await transport.changes({ cursor: cursor ?? 0, limit: SYNC_CHANGES_LIMIT_MAX }, abort.signal);
          } catch (error) {
            if (!(error instanceof SyncCursorExpiredError)) throw error;
            // 서버가 tombstone을 정리해 델타로는 삭제를 받을 수 없다 — 스냅샷으로 다시 맞춘 뒤 새 커서로 한 번 더 당긴다
            await resync();
            pullPending = true;
            continue;
          }
          assertActive();
          changed ||= delta.projects.some(isUnreportedProject) || delta.tasks.some(isUnreported);
          await applyTaskChanges(delta.tasks);
          await applyProjectChanges(delta.projects, delta.cursor);
          // 양쪽 컬렉션의 적용이 끝나기 전에는 커서를 전진시키지 않는다.
          cursor = delta.cursor;
          pullPending ||= delta.hasMore;
        } while (pullPending && !abort.signal.aborted && sourceCount > 0);
      } finally {
        if (changed) invalidateAggregates();
      }
      resetRetry();
      syncError.set(() => null);
    }).finally(() => {
      pulling = undefined;
    });
    return pulling;
  }

  /**
   * 커서 만료(T052 C) 복구 — 첫 로드 경로(snapshot)를 재사용해 프로젝트와 받아 둔 범위를 모두 다시 받는다.
   * 스냅샷에 없는 행은 서버에서 지워졌거나 범위를 벗어난 것이므로 원본에서 뺀다(삭제 표식은 남기지 않아
   * 나중에 다른 범위로 다시 들어오면 받아들인다). 커서는 가장 이른 스냅샷의 것으로 — 그 뒤 변경은 델타가 다시 준다.
   */
  async function resync(): Promise<void> {
    const taskScopes = [...scopes.values()]
      .filter((entry) => entry.loaded && entry.scope.kind !== 'projects')
      .map((entry) => entry.scope);
    const snapshots: TaskRangeResponse[] = [];
    for (const scope of [{ kind: 'projects' } as const, ...taskScopes]) {
      snapshots.push(await transport.snapshot(scope, abort.signal));
      assertActive();
    }
    const liveTasks = new Set(snapshots.flatMap((snapshot) => snapshot.tasks.map((row) => row.id)));
    const liveProjects = new Set(snapshots.flatMap((snapshot) => snapshot.projects.map((row) => row.id)));
    const staleTasks = [...tasks.values()].filter(
      (row) => !liveTasks.has(row.id) && taskScopes.some((scope) => matchesScope(row, scope)),
    );
    if (taskSink && staleTasks.length) {
      taskSink.begin();
      for (const row of staleTasks) {
        if (!taskKeys.delete(row.id)) continue;
        versions.delete(row.id);
        taskSink.write({ type: 'delete', key: row.id });
      }
      await taskSink.commit();
    }
    const staleProjects = [...projectKeys].filter((id) => !liveProjects.has(id));
    if (projectSink && staleProjects.length) {
      projectSink.begin();
      for (const id of staleProjects) {
        projectKeys.delete(id);
        projectSeqs.delete(id);
        projectSink.write({ type: 'delete', key: id });
      }
      await projectSink.commit();
    }
    for (const snapshot of snapshots) {
      await applyTasks(snapshot.tasks);
      await applyProjects(snapshot.projects, snapshot.cursor);
    }
    cursor = Math.min(...snapshots.map((snapshot) => snapshot.cursor));
    invalidateAggregates();
  }

  async function installSnapshot(snapshot: TaskRangeResponse, scope: TaskScope) {
    assertActive();
    await applyTasks(snapshot.tasks);
    await applyProjects(snapshot.projects, snapshot.cursor);
    // 새 범위의 커서로 기존 범위의 미수신 변경을 건너뛰지 않는다.
    cursor ??= snapshot.cursor;
    const entry = scopes.get(scopeKey(scope));
    if (entry) entry.loaded = true;
    connect();
  }

  function entryFor(scope: TaskScope): ScopeEntry {
    const key = scopeKey(scope);
    let entry = scopes.get(key);
    if (!entry) {
      entry = { scope, refs: 0, loaded: false };
      scopes.set(key, entry);
    }
    return entry;
  }

  function prune() {
    if (!taskSink || pendingActions > 0) return;
    const unused = [...tasks.values()].filter((task) => !wanted(task));
    if (!unused.length) return;
    taskSink.begin();
    for (const task of unused) {
      if (!taskKeys.delete(task.id)) continue;
      // 범위 해제는 서버 삭제가 아니다. 재조회에서 같은 버전도 다시 들어올 수 있다.
      versions.delete(task.id);
      taskSink.write({ type: 'delete', key: task.id });
    }
    void Promise.resolve(taskSink.commit()).catch(() => {});
  }

  function retainCache(entry: ScopeEntry) {
    clearTimeout(entry.timer);
    if (entry.refs > 0 || abort.signal.aborted || scopes.get(scopeKey(entry.scope)) !== entry) return;
    entry.timer = setTimeout(() => {
      if (entry.refs > 0) return;
      scopes.delete(scopeKey(entry.scope));
      prune();
    }, gcTime);
  }

  function load(entry: ScopeEntry): Promise<void> {
    if (entry.loaded) return Promise.resolve();
    entry.pending ??= read(async () => {
      const owner = taskSink;
      const snapshot = await transport.snapshot(entry.scope, abort.signal);
      assertActive();
      if (taskSink !== owner || scopes.get(scopeKey(entry.scope)) !== entry) return;
      await installSnapshot(snapshot, entry.scope);
    }).finally(() => {
      entry.pending = undefined;
      retainCache(entry);
    });
    return entry.pending;
  }

  for (const scope of options.initial?.scopes ?? []) {
    const entry = entryFor(scope);
    entry.loaded = true;
    retainCache(entry);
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
          taskSink = params;
          sourceCount++;
          if (taskSeed) {
            params.begin();
            for (const task of taskSeed) {
              params.write({ type: 'insert', value: task });
              taskKeys.add(task.id);
              versions.set(task.id, task.version);
            }
            params.commit();
            taskSeed = undefined;
          }
          params.markReady();
          connect();
          return {
            loadSubset(subset) {
              const entry = entryFor(scopeFromSubset(subset));
              acquisitions.set(subset, entry);
              entry.refs++;
              clearTimeout(entry.timer);
              return entry.loaded ? true : load(entry);
            },
            unloadSubset(subset) {
              const entry = acquisitions.get(subset);
              if (!entry) return;
              acquisitions.delete(subset);
              entry.refs--;
              retainCache(entry);
            },
            cleanup() {
              taskSink = undefined;
              sourceCount--;
              for (const entry of scopes.values()) clearTimeout(entry.timer);
              scopes.clear();
              versions.clear();
              taskKeys.clear();
              stopIfIdle();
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
          projectSink = params;
          sourceCount++;
          if (projectSeed) {
            params.begin();
            for (const project of projectSeed) {
              params.write({ type: 'insert', value: project });
              projectKeys.add(project.id);
              projectSeqs.set(project.id, cursor ?? 0);
            }
            params.commit();
            projectSeed = undefined;
            params.markReady();
            connect();
          } else {
            void read(async () => {
              const snapshot = await transport.snapshot({ kind: 'projects' }, abort.signal);
              if (projectSink !== params) return;
              await installSnapshot(snapshot, { kind: 'projects' });
              params.markReady();
            }).catch((error: unknown) => {
              if (projectSink === params) params.fail(error);
            });
          }
          return () => {
            projectSink = undefined;
            sourceCount--;
            projectKeys.clear();
            projectSeqs.clear();
            stopIfIdle();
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

  async function preload(scope: TaskScope) {
    assertActive();
    if (scope.kind === 'projects') {
      await projectView().preload();
      return;
    }
    await Promise.all([taskView(scope).preload(), projectView().preload()]);
  }

  // useLiveSuspenseQuery는 준비되지 않은 조회를 만나면 먼저 suspend한다. SSR 데이터로 채운 조회는
  // 첫 렌더 전에 준비해 서버 HTML과 브라우저 hydration이 같은 내용을 그리게 한다.
  if (options.initial) {
    if (projectSeed)
      void projectView()
        .preload()
        .catch(() => {});
    for (const scope of options.initial.scopes) {
      if (scope.kind !== 'projects')
        void taskView(scope)
          .preload()
          .catch(() => {});
    }
  }

  const commands = createTaskCommands({
    db,
    tasks,
    projects,
    transport,
    signal: abort.signal,
    async retain() {
      assertActive();
      // 진행 중인 액션은 페이지 언마운트·컬렉션 GC와 독립적으로 완료한다.
      const a = tasks.subscribeChanges(() => {});
      const b = projects.subscribeChanges(() => {});
      pendingActions++;
      try {
        await projects.preload();
      } catch (error) {
        a.unsubscribe();
        b.unsubscribe();
        pendingActions--;
        throw error;
      }
      return () => {
        pendingActions--;
        a.unsubscribe();
        b.unsubscribe();
        prune();
      };
    },
    applyTask: (task) => applyTasks([task]),
    confirmTask(task) {
      const applied = applyTasks([task]);
      report(task);
      return applied;
    },
    async confirmRemoval(id) {
      const removal = { id, version: Number.POSITIVE_INFINITY };
      await removeTasks([removal]);
      report(removal);
    },
    // 프로젝트 생성은 낙관적으로 반영하지 않으므로 createProject는 응답 후 원본에 추가한다.
    confirmProject(project, syncSeq) {
      const applied = applyProjects([project], syncSeq);
      reportedProjectSeqs.set(project.id, syncSeq);
      invalidateAggregates();
      return applied;
    },
  });

  return {
    userId,
    tasks,
    projects,
    commands,
    syncError: syncError as ReadonlyAtom<unknown>,
    taskView,
    projectView,
    summaryView: summaries.view,
    insights,
    preloadSummaries: summaries.preload,
    preload,
    pull,
    dehydrate(): TaskHydration {
      return {
        userId,
        cursor,
        summaries: summaries.dehydrate(),
        tasks: [...tasks.values()].map((task) => parseOutput('task', taskSchema, task)),
        projects: [...projects.values()].map((project) => parseOutput('project', projectSchema, project)),
        scopes: [...scopes.values()].filter((entry) => entry.loaded).map((entry) => entry.scope),
      };
    },
    async dispose() {
      abort.abort();
      stopStream?.();
      stopStream = undefined;
      clearTimeout(retryTimer);
      for (const entry of scopes.values()) clearTimeout(entry.timer);
      await db.cleanup();
      summaries.clear();
      insights.clear();
    },
  };
}

export type TaskServerCache = ReturnType<typeof createTaskServerCache>;
