import type { Collection, DbClient } from '@tanstack/react-db';
import type { Project, Task, TaskPatch, TaskStatus } from '@tooday/shared';
import type { CreateProjectInput, CreateTaskInput, TaskTransport } from '@/entities/task/ports';

/** 도는 액션. `resyncs`는 시작할 때까지 다시 맞춘 횟수다. */
export type Action = { id: string; resyncs: number };

type TaskCommandDependencies = {
  db: DbClient;
  tasks: Collection<Task, string>;
  projects: Collection<Project, string>;
  transport: TaskTransport;
  signal: AbortSignal;
  whileActing<T>(id: string, work: (action: Action) => Promise<T>): Promise<T>;
  confirmTask(action: Action, task: Task): Promise<void>;
  confirmSave(action: Action, task: Task): void;
  showSaved(): Promise<void>;
  confirmRemoval(id: string): Promise<void>;
  confirmProject(project: Project, syncSeq: number): Promise<void>;
};

export function createTaskCommands(deps: TaskCommandDependencies) {
  const { db, tasks, transport, signal, whileActing } = deps;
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
   * 낙관적 변경을 걸 수 없으므로 그 행도 이 트랜잭션이 낙관적으로 넣는다. 원본에는 서버의 응답만 들어간다.
   */
  function update(id: string, patch: TaskPatch, known?: Task): Promise<void> {
    return whileActing(id, async (action) => {
      check();
      const transaction = db.createTransaction({
        mutationFn: async () => {
          const { task } = await send(id, () => transport.update({ id, patch }, signal));
          check();
          // 동기화 커밋은 이 트랜잭션이 끝날 때 함께 보인다. 그때 다른 저장이 돌고 있으면 showSaved가 보인다.
          deps.confirmSave(action, task);
        },
      });
      try {
        transaction.mutate(() => {
          if (known && !tasks.has(id)) tasks.insert(known);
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
      await deps.showSaved();
    });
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
    createTask: (input: CreateTaskInput): Promise<Task> =>
      whileActing(input.id, async (action) => {
        check();
        // T066: id는 부르는 쪽이 정한다. 같은 id로 다시 보내면 서버는 살아 있는 행을 돌려주고, 지워졌으면 TASK_NOT_FOUND로 거절한다(T276).
        const { task } = await transport.create(input, signal);
        check();
        await deps.confirmTask(action, task);
        return task;
      }),
    createProject: (input: CreateProjectInput): Promise<Project> =>
      whileActing(input.id, async () => {
        check();
        const { project, syncSeq } = await transport.createProject(input, signal);
        check();
        await deps.confirmProject(project, syncSeq);
        return project;
      }),
    deleteTask: ({ taskId }: { taskId: string }): Promise<void> =>
      whileActing(taskId, async () => {
        check();
        // 상세 화면에서 성공 전 갑자기 대상이 사라지지 않도록 삭제는 서버 확인 후 반영한다.
        await send(taskId, () => transport.remove(taskId, signal));
        check();
        await deps.confirmRemoval(taskId);
      }),
  };
}
