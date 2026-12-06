import { analyzeTaskPatterns, insightWindows, OVERDUE_LIMIT } from '@bff/modules/task/insights';
import type { ProjectStore, TaskStore, TaskSyncReader } from '@bff/modules/task/ports';
import { DOMAIN_ERROR_CODES, DomainError } from '@bff/platform/errors';
import type { SyncBroker } from '@bff/platform/sync-broker';
import { protectedProcedure, router } from '@bff/trpc/init';
import type {
  Project,
  ProjectDetailResponse,
  ProjectListResponse,
  SyncChangesResponse,
  Task,
  TaskInsightsResponse,
  TaskRangeResponse,
} from '@tooday/shared';
import {
  createProjectRequestSchema,
  createTaskRequestSchema,
  projectDetailRequestSchema,
  syncChangesRequestSchema,
  taskIdRequestSchema,
  taskInsightsRequestSchema,
  taskRangeRequestSchema,
  taskScopeSchema,
  updateTaskRequestSchema,
} from '@tooday/shared';

export interface TaskRouterDeps {
  tasks: TaskStore;
  projects: ProjectStore;
  sync: SyncBroker;
  taskSync: TaskSyncReader;
}

export function createTaskRouter({ tasks, projects, sync, taskSync }: TaskRouterDeps) {
  /** 이 유저의 프로젝트를 찾는다 — 없거나 남의 것이면 PROJECT_NOT_FOUND */
  async function requireOwnedProject(userId: string, projectId: string): Promise<Project> {
    const project = await projects.findById({ userId, id: projectId });
    if (!project) {
      throw new DomainError(DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND);
    }
    return project;
  }

  /** 저장이 성공한 뒤에만 부른다 — 변경 신호를 보내고 응답을 그대로 돌려준다 */
  function notifyChanged<T>(userId: string, response: T): T {
    sync.notify(userId);
    return response;
  }

  return router({
    snapshot: protectedProcedure
      .input(taskScopeSchema)
      .query(({ ctx, input }) => taskSync.snapshot({ userId: ctx.userId, scope: input })),
    /** 메인(오늘) 화면 주간 창 데이터 + 동기화 커서 */
    range: protectedProcedure.input(taskRangeRequestSchema).query(async ({ ctx, input }): Promise<TaskRangeResponse> => {
      return taskSync.range({ userId: ctx.userId, ...input });
    }),

    /** 태스크 상세 화면 — 단건 조회 */
    byId: protectedProcedure.input(taskIdRequestSchema).query(async ({ ctx, input }): Promise<{ task: Task }> => {
      const task = await tasks.findById({ userId: ctx.userId, id: input.id });
      if (!task) {
        throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND);
      }
      return { task };
    }),

    create: protectedProcedure.input(createTaskRequestSchema).mutation(async ({ ctx, input }) => {
      if (input.projectId !== null) {
        await requireOwnedProject(ctx.userId, input.projectId);
      }
      const task = await tasks.create({ userId: ctx.userId, ...input });
      return notifyChanged(ctx.userId, { task });
    }),

    /**
     * 의도 기반 부분 업데이트 — patch의 필드만 최신 행에 적용한다.
     * 같은 필드의 경합은 나중 의도가 이기고(LWW), 다른 필드끼리는 충돌하지 않는다.
     */
    update: protectedProcedure.input(updateTaskRequestSchema).mutation(async ({ ctx, input }) => {
      if (typeof input.patch.projectId === 'string') {
        await requireOwnedProject(ctx.userId, input.patch.projectId);
      }
      const task = await tasks.update({ userId: ctx.userId, ...input });
      if (!task) {
        throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND);
      }
      return notifyChanged(ctx.userId, { task });
    }),

    /** 소프트 삭제 — tombstone이 델타로 다른 기기에 전파된다 */
    delete: protectedProcedure.input(taskIdRequestSchema).mutation(async ({ ctx, input }) => {
      const removed = await tasks.remove({ userId: ctx.userId, id: input.id });
      if (!removed) {
        throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND);
      }
      return notifyChanged(ctx.userId, { id: input.id });
    }),

    /** 델타 동기화 — 커서 이후의 변경 전부 (tombstone 포함) */
    changes: protectedProcedure.input(syncChangesRequestSchema).query(async ({ ctx, input }): Promise<SyncChangesResponse> => {
      return taskSync.changes({ userId: ctx.userId, ...input });
    }),

    createProject: protectedProcedure.input(createProjectRequestSchema).mutation(async ({ ctx, input }) => {
      const project = await projects.create({ userId: ctx.userId, ...input });
      return notifyChanged(ctx.userId, { project });
    }),

    /** 프로젝트 목록 화면 — 프로젝트 라벨에 진행률(완료/전체)을 붙여 내려준다 */
    projects: protectedProcedure.query(async ({ ctx }): Promise<ProjectListResponse> => {
      const [projectList, counts] = await Promise.all([projects.listByUser(ctx.userId), tasks.countsByProject(ctx.userId)]);
      const countById = new Map(counts.map((count) => [count.projectId, count]));
      return {
        projects: projectList.map((project) => {
          const count = countById.get(project.id);
          return { ...project, totalCount: count?.total ?? 0, doneCount: count?.done ?? 0 };
        }),
      };
    }),

    /**
     * 인사이트 탭 — 지표 창 [today-N, today-1](오늘 제외)과 직전 동일 기간을 한 번에 읽고,
     * 밀린 일(date < today, 미완료)과 함께 순수 함수로 집계한다. 서버 집계 Query라 동기화 커서는 없다.
     */
    insights: protectedProcedure.input(taskInsightsRequestSchema).query(async ({ ctx, input }): Promise<TaskInsightsResponse> => {
      const { today, days } = input;
      const { current, previous } = insightWindows(today, days);
      const [rangeTasks, overdue, projectList] = await Promise.all([
        tasks.listForInsights({ userId: ctx.userId, from: previous.from, to: current.to }),
        tasks.listOverdue({ userId: ctx.userId, before: today, limit: OVERDUE_LIMIT }),
        projects.listByUser(ctx.userId),
      ]);
      return analyzeTaskPatterns({
        tasks: rangeTasks.filter((task) => task.date >= current.from),
        prevTasks: rangeTasks.filter((task) => task.date < current.from),
        overdue: overdue.tasks,
        overdueCount: overdue.count,
        projects: projectList,
        today,
        days,
      });
    }),

    /** 프로젝트 상세(보드) — 프로젝트 라벨과 그 프로젝트의 태스크 전부 */
    project: protectedProcedure
      .input(projectDetailRequestSchema)
      .query(async ({ ctx, input }): Promise<ProjectDetailResponse> => {
        const project = await requireOwnedProject(ctx.userId, input.projectId);
        const taskList = await tasks.listByProject({ userId: ctx.userId, projectId: input.projectId });
        return { project, tasks: taskList };
      }),
  });
}
