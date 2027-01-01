import type {
  Project,
  ProjectChange,
  SyncChangesResponse,
  Task,
  TaskChange,
  TaskScope,
  TaskSnapshotResponse,
} from '@tooday/shared';
import { matchesAny } from '@/entities/task/scope';
import { createSyncedRows, type Stamped, type StampedId } from '@/entities/task/synced-rows';

export interface HeldRows {
  tasks: StampedId[];
  projects: StampedId[];
}

interface SourceRowsRules {
  loadedScopes(): readonly TaskScope[];
  acceptsNew(task: Task): boolean;
}

function missingFrom(answered: readonly { id: string }[], held: readonly StampedId[]): StampedId[] {
  const ids = new Set(answered.map(({ id }) => id));
  return held.filter(({ id }) => !ids.has(id));
}

export const byVersion = (task: Task): Stamped<Task> => ({ row: task, stamp: task.version });

export function createSourceRows({ loadedScopes, acceptsNew }: SourceRowsRules) {
  const taskRows = createSyncedRows<Task>();
  const projectRows = createSyncedRows<Project>();

  async function applyTaskChanges(changes: readonly TaskChange[]): Promise<void> {
    await taskRows.remove(changes.filter((change) => change.deleted).map(({ id, version }) => ({ id, stamp: version })));
    await taskRows.apply(
      changes.filter((change) => !change.deleted).map(({ syncSeq: _seq, deleted: _deleted, ...task }) => byVersion(task)),
      acceptsNew,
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

  return {
    tasks: taskRows,
    projects: projectRows,
    async applyDelta({ tasks, projects }: Pick<SyncChangesResponse, 'tasks' | 'projects'>): Promise<void> {
      await applyTaskChanges(tasks);
      await applyProjectChanges(projects);
    },
    hasLoaded(scope: TaskScope): boolean {
      if (scope.kind !== 'task') return false;
      return taskRows.refs((task) => task.id === scope.id && matchesAny(task, loadedScopes())).length > 0;
    },
    heldIn(asked: readonly TaskScope[]): HeldRows {
      const others = loadedScopes().filter((scope) => !asked.includes(scope));
      return {
        tasks: taskRows.refs((task) => matchesAny(task, asked) && !matchesAny(task, others)),
        projects: projectRows.refs(),
      };
    },
    /**
     * 받은 스냅샷은 물은 범위의 전부다. 있던 업무(held)가 어느 스냅샷에도 없으면 서버에서 지워졌거나 범위를 벗어난 것이므로 원본에서 뺀다.
     * 뺀 업무는 들은 버전만 남아, 나중에 다른 범위로 다시 들어오면 같은 버전부터 받아들인다(T333). 묻지 않은 범위가 받아 둔 업무는
     * 아직 그 범위에 있을 수 있어 held에 넣지 않는다. 그 업무는 델타가 맡는다. 프로젝트도 어느 스냅샷에도 없으면 빼지만,
     * 스냅샷이 모두 그 프로젝트의 stamp보다 앞의 것이면 만들기 전에 읽은 답일 수 있어 델타에 맡긴다(T333).
     */
    async applySnapshots(snapshots: readonly TaskSnapshotResponse[], held: HeldRows): Promise<void> {
      const answered = {
        tasks: snapshots.flatMap((snapshot) => snapshot.tasks),
        projects: snapshots.flatMap((snapshot) => snapshot.projects),
      };
      await taskRows.forget(missingFrom(answered.tasks, held.tasks));
      const latestCursor = Math.max(...snapshots.map((snapshot) => snapshot.cursor));
      await projectRows.forget(missingFrom(answered.projects, held.projects).filter(({ stamp }) => stamp <= latestCursor));
      for (const snapshot of snapshots) {
        await taskRows.apply(snapshot.tasks.map(byVersion));
        await projectRows.apply(snapshot.projects.map((project) => ({ row: project, stamp: snapshot.cursor })));
      }
    },
  };
}
