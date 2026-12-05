import type { Collection, DbClient } from '@tanstack/react-db';
import type { CreateProjectRequest, CreateTaskRequest, Project, Task, TaskPatch, TaskStatus } from '@tooday/shared';
import type { TaskTransport } from '@/entities/task/ports';

type TaskCommandDependencies = {
  db: DbClient;
  tasks: Collection<Task, string>;
  projects: Collection<Project, string>;
  transport: TaskTransport;
  signal: AbortSignal;
  /** 서버 집계(프로젝트 진행률·패턴 인사이트)를 다시 불러오게 한다. */
  invalidateAggregates(): void;
  retain(): Promise<() => void>;
  applyTask(task: Task): Promise<void>;
  removeTask(id: string): Promise<void>;
  applyProject(project: Project): Promise<void>;
};

export function createTaskCommands(deps: TaskCommandDependencies) {
  const { db, tasks, transport, signal } = deps;
  // 같은 업무의 요청 순서가 사용자의 의도 순서와 일치하도록 한다. 다른 업무는 병렬이다.
  const queues = new Map<string, Promise<unknown>>();
  const check = () => {
    if (signal.aborted) throw new DOMException('인증 세션이 종료되었습니다.', 'AbortError');
  };
  function send<T>(id: string, operation: () => Promise<T>): Promise<T> {
    const result = (queues.get(id) ?? Promise.resolve())
      .catch(() => {})
      .then(() => {
        check();
        return operation();
      });
    queues.set(id, result);
    void result
      .finally(() => {
        if (queues.get(id) === result) queues.delete(id);
      })
      .catch(() => {});
    return result;
  }

  /**
   * `known`은 화면 범위 밖에서 집계 Query로 얻은 태스크(예: 인사이트의 밀린 일)다. 컬렉션에 행이 없으면
   * 낙관적 변경을 걸 수 없으므로 서버가 준 행을 먼저 원본에 넣는다. 액션이 끝나면 범위 밖 행은 prune이 정리한다.
   */
  async function update(id: string, patch: TaskPatch, known?: Task): Promise<void> {
    const release = await deps.retain();
    try {
      check();
      if (known && !tasks.has(id)) await deps.applyTask(known);
      check();
      const transaction = db.createTransaction({
        mutationFn: async () => {
          const { task } = await send(id, () => transport.update({ id, patch }, signal));
          check();
          // 동기화 커밋은 이 트랜잭션이 끝날 때 함께 보인다. 여기서 기다리면 서로를 기다리며 멈춘다.
          void deps.applyTask(task);
          deps.invalidateAggregates();
        },
      });
      try {
        transaction.mutate(() => {
          tasks.update(id, (draft) => {
            Object.assign(draft, patch);
          });
        });
      } catch (error) {
        // 스키마 검증 같은 동기 오류도 pending 트랜잭션을 남기지 않는다.
        void transaction.when('settled').catch(() => {});
        transaction.rollback();
        throw error;
      }
      // 실패 시 DB가 이 트랜잭션의 낙관적 변경만 제거한다. 원본 스냅샷을 복원하지 않는다.
      await transaction.when('settled');
    } finally {
      release();
    }
  }

  return {
    renameTask: ({ taskId, title }: { taskId: string; title: string }) => update(taskId, { title: title.trim() }),
    setTaskStatus: ({ taskId, status, task }: { taskId: string; status: TaskStatus; task?: Task }) =>
      update(taskId, { status }, task),
    /** 날짜만 옮긴다(시각·기간 유지). 인사이트의 '오늘로'처럼 시각을 건드리지 않는 이동에 쓴다. */
    moveTaskToDate: ({ taskId, date, task }: { taskId: string; date: string; task?: Task }) => update(taskId, { date }, task),
    moveTaskToProject: ({ taskId, projectId }: { taskId: string; projectId: string | null }) => update(taskId, { projectId }),
    rescheduleTask: ({
      taskId,
      date,
      startAt,
      durationMin,
    }: {
      taskId: string;
      date?: string;
      startAt: string;
      durationMin: number;
    }) => update(taskId, { ...(date === undefined ? {} : { date }), startAt, durationMin }),
    async createTask(input: CreateTaskRequest): Promise<Task> {
      const release = await deps.retain();
      try {
        check();
        // T066: 클라이언트 ID — 전송 계층이 재시도해도 서버가 같은 행을 돌려준다.
        const { task } = await transport.create({ ...input, id: input.id ?? crypto.randomUUID() }, signal);
        check();
        await deps.applyTask(task);
        deps.invalidateAggregates();
        return task;
      } finally {
        release();
      }
    },
    async createProject(input: CreateProjectRequest): Promise<Project> {
      const release = await deps.retain();
      try {
        check();
        const { project } = await transport.createProject({ ...input, id: input.id ?? crypto.randomUUID() }, signal);
        check();
        await deps.applyProject(project);
        deps.invalidateAggregates();
        return project;
      } finally {
        release();
      }
    },
    async deleteTask({ taskId }: { taskId: string }): Promise<void> {
      const release = await deps.retain();
      try {
        check();
        // 상세 화면에서 성공 전 갑자기 대상이 사라지지 않도록 삭제는 서버 확인 후 반영한다.
        await send(taskId, () => transport.remove(taskId, signal));
        check();
        await deps.removeTask(taskId);
        deps.invalidateAggregates();
      } finally {
        release();
      }
    },
  };
}
