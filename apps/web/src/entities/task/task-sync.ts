import type { LoadSubsetOptions, SyncConfig } from '@tanstack/react-db';
import {
  type Project,
  SYNC_CHANGES_LIMIT_MAX,
  type SyncChangesResponse,
  type Task,
  type TaskScope,
  type TaskSnapshotResponse,
} from '@tooday/shared';
import type { TaskAggregates } from '@/entities/task/aggregates';
import { createChangeFeed } from '@/entities/task/change-feed';
import type { Action } from '@/entities/task/commands';
import { createHeldScopes, type ScopeHold } from '@/entities/task/held-scopes';
import { SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import { createProjectLoad } from '@/entities/task/project-load';
import { scopeFromSubset } from '@/entities/task/scope';
import { byVersion, createSourceRows, type HeldRows } from '@/entities/task/source-rows';
import { createSyncCursor, type PulledPage } from '@/entities/task/sync-cursor';

interface InitialSource {
  cursor: number | null;
  tasks: Task[];
  projects: Project[];
  scopes: TaskScope[];
}

interface TaskSyncDependencies {
  transport: Pick<TaskTransport, 'snapshot' | 'changes' | 'subscribe'>;
  signal: AbortSignal;
  gcTime: number;
  realtime: boolean;
  initial?: InitialSource;
  aggregates: Pick<TaskAggregates, 'noteDelta' | 'refreshIfOutdated' | 'invalidate' | 'reportTask' | 'reportProject'>;
}

interface FetchedScope {
  scope: TaskScope;
  held: HeldRows;
  snapshot: TaskSnapshotResponse;
  projectsArrived(): void;
}

export function createTaskSync({ transport, signal, gcTime, realtime, initial, aggregates }: TaskSyncDependencies) {
  const holds = new WeakMap<LoadSubsetOptions, ScopeHold>();
  const cursor = createSyncCursor(initial?.cursor ?? null);
  let projectSeed = initial?.cursor !== null ? initial?.projects : undefined;
  let taskSeed = initial?.tasks;
  let sourceCount = 0;
  const acting = new Set<Action>();
  const overtaken = new Set<Action>();
  let resyncs = 0;
  const feed = createChangeFeed({
    canPull: () => !signal.aborted && cursor.current() !== null && sourceCount > 0,
    subscribe: (onSignal) => transport.subscribe(onSignal),
    readPage: readChangePage,
    onPulled: aggregates.refreshIfOutdated,
  });
  const scopes = createHeldScopes(
    {
      gcTime,
      signal,
      isAnswered: (scope) => rows.hasLoaded(scope),
      onAnswered: catchUp,
      fetch: fetchScope,
      install: installScope,
      onExpire: prune,
    },
    initial?.scopes,
  );
  const rows = createSourceRows({
    loadedScopes: scopes.loaded,
    acceptsNew: (task) => isActing(task.id) || scopes.covers(task),
  });
  const projectLoad = createProjectLoad<FetchedScope>({
    fetch: () => fetchScope({ kind: 'projects' }),
    install: installScope,
  });

  const assertActive = () => {
    if (signal.aborted) throw new DOMException('인증 세션이 종료되었습니다.', 'AbortError');
  };

  const isActing = (id: string): boolean => [...acting].some((action) => action.id === id);

  // 초기 스냅샷과 SSE 연결 사이의 변경은 서버가 연결마다 보내는 첫 신호로 회수한다.
  function connect() {
    if (realtime) feed.connect();
  }

  function catchUp() {
    if (realtime) feed.pullOrRetry();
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
      const held = { tasks: rows.tasks.refs(({ id }) => id === action.id), projects: rows.projects.refs() };
      await rows.applySnapshots([await fetchSnapshot({ kind: 'task', id: action.id })], held);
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
      delta = await transport.changes({ cursor: from, limit: SYNC_CHANGES_LIMIT_MAX }, signal);
    } catch (error) {
      if (!(error instanceof SyncCursorExpiredError)) throw error;
      // 서버가 tombstone을 정리해 델타로는 삭제를 받을 수 없다 — 스냅샷으로 다시 맞춘 뒤 새 커서로 한 번 더 당긴다
      return { cursor: await resync(), hasMore: true };
    }
    assertActive();
    aggregates.noteDelta(delta);
    // 양쪽 컬렉션의 적용이 끝나기 전에는 커서를 전진시키지 않는다.
    await rows.applyDelta(delta);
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
    await rows.applySnapshots(snapshots, rows.heldIn(asked));
    aggregates.invalidate();
    return Math.min(...snapshots.map((snapshot) => snapshot.cursor));
  }

  async function fetchSnapshot(scope: TaskScope): Promise<TaskSnapshotResponse> {
    assertActive();
    const snapshot = await transport.snapshot(scope, signal);
    assertActive();
    return snapshot;
  }

  // 묻는 사이에 저장하거나 만든 행을 빼지 않도록, 있던 행은 묻기 전에 고른다. 그사이 다른 범위로도 받은 행은 넣을 때 거른다.
  async function fetchScope(scope: TaskScope): Promise<FetchedScope> {
    const held = rows.heldIn([scope]);
    const projectsArrived = projectLoad.arriving();
    return { scope, held, projectsArrived, snapshot: await fetchSnapshot(scope) };
  }

  async function installScope({ scope, held, projectsArrived, snapshot }: FetchedScope): Promise<void> {
    const onlyHere = new Set(rows.heldIn([scope]).tasks.map(({ id }) => id));
    await rows.applySnapshots([snapshot], { ...held, tasks: held.tasks.filter(({ id }) => onlyHere.has(id)) });
    // 새 범위의 커서로 기존 범위의 미수신 변경을 건너뛰지 않는다.
    const rewinds = cursor.installed(snapshot.cursor);
    connect();
    if (rewinds) catchUp();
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
    void rows.tasks.forget(rows.tasks.refs((task) => !scopes.covers(task))).catch(() => {});
  }

  const taskSource: SyncConfig<Task, string> = {
    sync(params) {
      rows.tasks.attach(params, taskSeed?.map(byVersion));
      taskSeed = undefined;
      sourceCount++;
      params.markReady();
      connect();
      return {
        loadSubset(subset) {
          const hold = scopes.hold(scopeFromSubset(subset), subset.subscription ?? subset);
          holds.set(subset, hold);
          return hold.ready;
        },
        unloadSubset(subset) {
          holds.get(subset)?.release();
          holds.delete(subset);
        },
        cleanup() {
          rows.tasks.detach();
          scopes.clear();
          releaseSource();
        },
      };
    },
  };

  const projectSource: SyncConfig<Project, string> = {
    sync(params) {
      rows.projects.attach(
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
        rows.projects.detach();
        releaseSource();
      };
    },
  };

  return {
    taskSource,
    projectSource,
    projectsCarriedBy: projectLoad.carriedBy,
    askProjectsNow: projectLoad.askNow,
    // 첫 로드 이후 델타 동기화 실패. DB 0.9는 ready 이후 오류 상태를 두면 쓰기가 막혀 컬렉션 밖에 둔다.
    error: feed.error,
    pull: feed.pull,
    state: () => ({ cursor: cursor.current(), scopes: scopes.loaded() }),
    assertActive,
    async whileActing<T>(id: string, work: (action: Action) => Promise<T>): Promise<T> {
      assertActive();
      const action = { id, resyncs };
      acting.add(action);
      try {
        return await work(action);
      } finally {
        acting.delete(action);
        prune();
      }
    },
    confirmTask(action: Action, task: Task): Promise<void> {
      const applied = rows.tasks.apply([byVersion(task)]);
      noteConfirmed(action, task);
      return applied;
    },
    confirmSave(action: Action, task: Task): void {
      rows.tasks.applyWithSave([byVersion(task)]);
      noteConfirmed(action, task);
    },
    showSaved: rows.tasks.showHeld,
    async confirmRemoval(id: string): Promise<void> {
      await rows.tasks.remove([{ id, stamp: Number.POSITIVE_INFINITY }]);
      aggregates.reportTask({ id, version: Number.POSITIVE_INFINITY });
    },
    // 프로젝트 생성은 낙관적으로 반영하지 않으므로 createProject는 응답 후 원본에 추가한다.
    confirmProject(project: Project, syncSeq: number): Promise<void> {
      const applied = rows.projects.apply([{ row: project, stamp: syncSeq }]);
      aggregates.reportProject({ id: project.id, syncSeq });
      return applied;
    },
    disconnect: feed.disconnect,
    clearScopes: scopes.clear,
  };
}
