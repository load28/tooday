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
import { type Action, createTaskCommands } from '@/entities/task/commands';
import { createHeldScopes, type ScopeHold } from '@/entities/task/held-scopes';
import { openCollection } from '@/entities/task/open-collection';
import { SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import { createProjectLoad } from '@/entities/task/project-load';
import { taskQuery } from '@/entities/task/queries';
import { matchesAny, scopeFromSubset, scopeKey } from '@/entities/task/scope';
import { createSyncCursor, type PulledPage } from '@/entities/task/sync-cursor';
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

type TaskViewScope = Exclude<TaskScope, { kind: 'projects' }>;

interface HeldRows {
  tasks: StampedId[];
  projects: StampedId[];
}

interface FetchedScope {
  scope: TaskScope;
  held: HeldRows;
  snapshot: TaskRangeResponse;
  projectsArrived(): void;
}

function missingFrom(answered: readonly { id: string }[], held: readonly StampedId[]): StampedId[] {
  const ids = new Set(answered.map(({ id }) => id));
  return held.filter(({ id }) => !ids.has(id));
}

const byVersion = (task: Task): Stamped<Task> => ({ row: task, stamp: task.version });

export function createTaskServerCache(
  userId: string,
  transport: TaskTransport,
  options: { gcTime?: number; initial?: TaskHydration; realtime?: boolean } = {},
) {
  const gcTime = options.gcTime ?? TASK_GC_MS;
  const realtime = options.realtime !== false;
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
  const holds = new WeakMap<LoadSubsetOptions, ScopeHold>();
  const taskRows = createSyncedRows<Task>();
  const projectRows = createSyncedRows<Project>();
  const cursor = createSyncCursor(options.initial?.cursor ?? null);
  let projectSeed = options.initial?.cursor !== null ? options.initial?.projects : undefined;
  let taskSeed = options.initial?.tasks;
  let sourceCount = 0;
  const acting = new Set<Action>();
  const overtaken = new Set<Action>();
  let resyncs = 0;
  const feed = createChangeFeed({
    canPull: () => !abort.signal.aborted && cursor.current() !== null && sourceCount > 0,
    subscribe: (onSignal) => transport.subscribe(onSignal),
    readPage: readChangePage,
    onPulled: aggregates.refreshIfOutdated,
  });
  const scopes = createHeldScopes(
    { gcTime, signal: abort.signal, fetch: fetchScope, install: installScope, onExpire: prune },
    options.initial?.scopes,
  );
  const projectLoad = createProjectLoad<FetchedScope>({
    fetch: () => fetchScope({ kind: 'projects' }),
    install: installScope,
  });

  const assertActive = () => {
    if (abort.signal.aborted) throw new DOMException('인증 세션이 종료되었습니다.', 'AbortError');
  };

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

  function heldIn(asked: readonly TaskScope[]): HeldRows {
    const others = scopes.loaded().filter((scope) => !asked.includes(scope));
    return {
      tasks: taskRows.refs((task) => matchesAny(task, asked) && !matchesAny(task, others)),
      projects: projectRows.refs(),
    };
  }

  /**
   * 받은 스냅샷은 물은 범위의 전부다. 있던 행(held)이 어느 스냅샷에도 없으면 서버에서 지워졌거나 범위를 벗어난 것이므로 원본에서 뺀다.
   * 삭제 표식은 남기지 않아 나중에 다른 범위로 다시 들어오면 받아들인다. 묻지 않은 범위가 받아 둔 행은 아직 그 범위에 있을 수 있어
   * held에 넣지 않는다. 그 행은 델타가 맡는다.
   */
  async function applySnapshots(snapshots: readonly TaskRangeResponse[], held: HeldRows): Promise<void> {
    const answered = {
      tasks: snapshots.flatMap((snapshot) => snapshot.tasks),
      projects: snapshots.flatMap((snapshot) => snapshot.projects),
    };
    await taskRows.forget(missingFrom(answered.tasks, held.tasks));
    await projectRows.forget(missingFrom(answered.projects, held.projects));
    for (const snapshot of snapshots) {
      await taskRows.apply(snapshot.tasks.map(byVersion));
      await projectRows.apply(snapshot.projects.map((project) => ({ row: project, stamp: snapshot.cursor })));
    }
  }

  // 초기 스냅샷과 SSE 연결 사이의 변경도 연결할 때 회수한다.
  function connect() {
    if (realtime) feed.connect();
  }

  function releaseSource() {
    sourceCount--;
    if (sourceCount === 0) feed.disconnect();
  }

  /**
   * 다시 맞추면 커서가 그사이의 변경을 건너뛴다. 그전에 시작한 액션의 답은 건너뛴 이동·삭제를 모르는데 델타로도 오지 않으므로,
   * 답을 먼저 보이고 그 업무를 다시 읽어 맞춘다. 읽지 못하면 델타의 재시도가 이어서 읽는다.
   */
  async function recheckOvertaken(): Promise<void> {
    for (const action of overtaken) {
      const held = { tasks: taskRows.refs(({ id }) => id === action.id), projects: projectRows.refs() };
      await applySnapshots([await fetchSnapshot({ kind: 'task', id: action.id })], held);
      overtaken.delete(action);
      prune();
    }
  }

  async function readChangePage(): Promise<{ hasMore: boolean }> {
    const { hasMore } = await cursor.advance(pullChanges);
    if (!hasMore) await recheckOvertaken();
    return { hasMore };
  }

  async function pullChanges(from: number): Promise<PulledPage> {
    let delta: SyncChangesResponse;
    try {
      delta = await transport.changes({ cursor: from, limit: SYNC_CHANGES_LIMIT_MAX }, abort.signal);
    } catch (error) {
      if (!(error instanceof SyncCursorExpiredError)) throw error;
      // 서버가 tombstone을 정리해 델타로는 삭제를 받을 수 없다 — 스냅샷으로 다시 맞춘 뒤 새 커서로 한 번 더 당긴다
      return { cursor: await resync(), hasMore: true };
    }
    assertActive();
    aggregates.noteDelta(delta);
    await applyTaskChanges(delta.tasks);
    await applyProjectChanges(delta.projects);
    // 양쪽 컬렉션의 적용이 끝나기 전에는 커서를 전진시키지 않는다.
    return delta;
  }

  /**
   * 커서 만료(T052 C) 복구 — 첫 로드 경로(snapshot)를 재사용해 프로젝트와 받아 둔 범위를 모두 다시 받는다.
   * 커서는 가장 이른 스냅샷의 것으로 — 그 뒤 변경은 델타가 다시 준다.
   */
  async function resync(): Promise<number> {
    const snapshots = [await fetchSnapshot({ kind: 'projects' })];
    const asked: TaskScope[] = [];
    const unasked = () => scopes.loaded().find((scope) => scope.kind !== 'projects' && !asked.includes(scope));
    for (let scope = unasked(); scope; scope = unasked()) {
      asked.push(scope);
      snapshots.push(await fetchSnapshot(scope));
    }
    resyncs += 1;
    // 받는 중인 범위의 답은 커서가 건너뛴 삭제를 모를 수 있다.
    scopes.readPendingAgain();
    await applySnapshots(snapshots, heldIn(asked));
    aggregates.invalidate();
    return Math.min(...snapshots.map((snapshot) => snapshot.cursor));
  }

  async function fetchSnapshot(scope: TaskScope): Promise<TaskRangeResponse> {
    assertActive();
    const snapshot = await transport.snapshot(scope, abort.signal);
    assertActive();
    return snapshot;
  }

  // 묻는 사이에 저장하거나 만든 행을 빼지 않도록, 있던 행은 묻기 전에 고른다. 그사이 다른 범위로도 받은 행은 넣을 때 거른다.
  async function fetchScope(scope: TaskScope): Promise<FetchedScope> {
    const held = heldIn([scope]);
    const projectsArrived = projectLoad.arriving();
    return { scope, held, projectsArrived, snapshot: await fetchSnapshot(scope) };
  }

  async function installScope({ scope, held, projectsArrived, snapshot }: FetchedScope): Promise<void> {
    const onlyHere = new Set(heldIn([scope]).tasks.map(({ id }) => id));
    await applySnapshots([snapshot], { ...held, tasks: held.tasks.filter(({ id }) => onlyHere.has(id)) });
    // 새 범위의 커서로 기존 범위의 미수신 변경을 건너뛰지 않는다.
    const rewinds = cursor.installed(snapshot.cursor);
    connect();
    if (rewinds && realtime) feed.pullOrRetry();
    projectsArrived();
  }

  function noteConfirmed(action: Action, task: Task) {
    aggregates.reportTask(task);
    if (action.resyncs === resyncs) return;
    overtaken.add(action);
    feed.pullOrRetry();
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
          projectRows.attach(
            params,
            projectSeed?.map((project) => ({ row: project, stamp: cursor.current() ?? 0 })),
          );
          sourceCount++;
          if (projectSeed) {
            projectSeed = undefined;
            params.markReady();
            connect();
          } else {
            projectLoad.wait(params);
          }
          return () => {
            projectLoad.stop();
            projectRows.detach();
            releaseSource();
          };
        },
      },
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
    projectLoad.askNow();
    return opened;
  }

  async function openProjects() {
    await openProjectSource();
    await openCollection(projectView());
  }

  function openTasksCarryingProjects(scope: TaskViewScope): Promise<void> {
    void openCollection(projects).catch(() => {});
    const opened = openCollection(taskView(scope));
    projectLoad.carriedBy(opened);
    return opened;
  }

  async function preload(scope: TaskScope) {
    assertActive();
    if (scope.kind !== 'projects') await openTasksCarryingProjects(scope);
    await openProjects();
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
    async whileActing(id, work) {
      assertActive();
      const action = { id, resyncs };
      // 진행 중인 액션은 페이지 언마운트·컬렉션 GC와 독립적으로 완료한다.
      const kept = [tasks.subscribeChanges(() => {}), projects.subscribeChanges(() => {})];
      acting.add(action);
      try {
        await openProjectSource();
        return await work(action);
      } finally {
        acting.delete(action);
        for (const subscription of kept) subscription.unsubscribe();
        prune();
      }
    },
    confirmTask(action, task) {
      const applied = taskRows.apply([byVersion(task)]);
      noteConfirmed(action, task);
      return applied;
    },
    confirmSave(action, task) {
      taskRows.applyWithSave([byVersion(task)]);
      noteConfirmed(action, task);
    },
    showSaved: taskRows.showHeld,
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
        cursor: cursor.current(),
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
