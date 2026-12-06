import { describe, expect, it, spyOn } from 'bun:test';
import {
  InMemoryProjectStore,
  InMemorySyncCounter,
  InMemoryTaskStore,
  InMemoryTaskSyncReader,
} from '@bff/modules/task/adapters/memory';
import { createTaskRouter } from '@bff/modules/task/router';
import type { DomainErrorCode } from '@bff/platform/errors';
import { DOMAIN_ERROR_CODES, findDomainError } from '@bff/platform/errors';
import { InMemorySyncBroker } from '@bff/platform/sync-broker';
import type { TrpcContext } from '@bff/trpc/context';

const USER = 'user-1';
const OTHER_USER = 'user-2';
const MISSING_ID = 'missing';

function setup() {
  const counter = new InMemorySyncCounter();
  const tasks = new InMemoryTaskStore(counter);
  const projects = new InMemoryProjectStore(counter);
  const sync = new InMemorySyncBroker();
  const notify = spyOn(sync, 'notify');
  const findProject = spyOn(projects, 'findById');
  const taskRouter = createTaskRouter({ tasks, projects, sync, taskSync: new InMemoryTaskSyncReader(tasks, projects) });

  const ctx = (userId: string): TrpcContext => ({
    userId,
    hasCredential: true,
    refreshToken: null,
    setAuthCookies: () => {},
    clearAuthCookies: () => {},
    isNativeClient: false,
    sseConnections: { closeAllForUser: () => 0 },
    clientIp: '127.0.0.1',
    rateLimit: async () => {},
    securityEvent: () => {},
  });

  return {
    caller: taskRouter.createCaller(ctx(USER)),
    otherCaller: taskRouter.createCaller(ctx(OTHER_USER)),
    notify,
    findProject,
    /** 준비 단계 호출을 검증에서 빼기 위해 스파이 기록을 비운다 */
    resetSpies: () => {
      notify.mockClear();
      findProject.mockClear();
    },
  };
}

const NEW_TASK = { title: '할 일', date: '2026-12-06', startAt: '09:00', durationMin: 30 };
const NEW_PROJECT = { name: '프로젝트', color: 'blue' } as const;

async function expectDomainError(promise: Promise<unknown>, code: DomainErrorCode) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(findDomainError(error)?.code).toBe(code);
}

describe('task router — create', () => {
  it('projectId null이면 프로젝트 검사 없이 만들고 notify를 1회 보낸다', async () => {
    const { caller, notify, findProject } = setup();
    const result = await caller.create({ ...NEW_TASK, projectId: null });
    expect(Object.keys(result)).toEqual(['task']);
    expect(result.task).toMatchObject({ title: '할 일', projectId: null });
    expect(findProject).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(USER);
  });

  it('자기 프로젝트에는 만들 수 있다', async () => {
    const { caller, notify, resetSpies } = setup();
    const { project } = await caller.createProject(NEW_PROJECT);
    resetSpies();
    const { task } = await caller.create({ ...NEW_TASK, projectId: project.id });
    expect(task.projectId).toBe(project.id);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('없는 projectId면 PROJECT_NOT_FOUND이고 notify하지 않는다', async () => {
    const { caller, notify } = setup();
    await expectDomainError(caller.create({ ...NEW_TASK, projectId: MISSING_ID }), DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND);
    expect(notify).not.toHaveBeenCalled();
  });

  it('남의 projectId면 PROJECT_NOT_FOUND이고 notify하지 않는다', async () => {
    const { caller, otherCaller, notify, resetSpies } = setup();
    const { project } = await otherCaller.createProject(NEW_PROJECT);
    resetSpies();
    await expectDomainError(caller.create({ ...NEW_TASK, projectId: project.id }), DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND);
    expect(notify).not.toHaveBeenCalled();
  });
});

describe('task router — update', () => {
  it('성공하면 {task}를 돌려주고 notify를 1회 보낸다', async () => {
    const { caller, notify, resetSpies } = setup();
    const { task } = await caller.create({ ...NEW_TASK, projectId: null });
    resetSpies();
    const result = await caller.update({ id: task.id, patch: { title: '바뀜' } });
    expect(Object.keys(result)).toEqual(['task']);
    expect(result.task.title).toBe('바뀜');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(USER);
  });

  it('patch.projectId가 없는 프로젝트면 PROJECT_NOT_FOUND이고 notify하지 않는다', async () => {
    const { caller, notify, resetSpies } = setup();
    const { task } = await caller.create({ ...NEW_TASK, projectId: null });
    resetSpies();
    await expectDomainError(
      caller.update({ id: task.id, patch: { projectId: MISSING_ID } }),
      DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND,
    );
    expect(notify).not.toHaveBeenCalled();
  });

  it('patch.projectId null(프로젝트 해제)은 프로젝트 검사를 하지 않는다', async () => {
    const { caller, findProject, resetSpies } = setup();
    const { project } = await caller.createProject(NEW_PROJECT);
    const { task } = await caller.create({ ...NEW_TASK, projectId: project.id });
    resetSpies();
    const result = await caller.update({ id: task.id, patch: { projectId: null } });
    expect(result.task.projectId).toBeNull();
    expect(findProject).not.toHaveBeenCalled();
  });

  it('없는 태스크면 TASK_NOT_FOUND이고 notify하지 않는다', async () => {
    const { caller, notify } = setup();
    await expectDomainError(caller.update({ id: MISSING_ID, patch: { title: 'x' } }), DOMAIN_ERROR_CODES.TASK_NOT_FOUND);
    expect(notify).not.toHaveBeenCalled();
  });
});

describe('task router — delete', () => {
  it('성공하면 {id}를 돌려주고 notify를 1회 보낸다', async () => {
    const { caller, notify, resetSpies } = setup();
    const { task } = await caller.create({ ...NEW_TASK, projectId: null });
    resetSpies();
    const result = await caller.delete({ id: task.id });
    expect(result).toEqual({ id: task.id });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(USER);
  });

  it('없는 태스크면 TASK_NOT_FOUND이고 notify하지 않는다', async () => {
    const { caller, notify } = setup();
    await expectDomainError(caller.delete({ id: MISSING_ID }), DOMAIN_ERROR_CODES.TASK_NOT_FOUND);
    expect(notify).not.toHaveBeenCalled();
  });
});

describe('task router — projects', () => {
  it('createProject는 {project}를 돌려주고 notify를 1회 보낸다', async () => {
    const { caller, notify } = setup();
    const result = await caller.createProject(NEW_PROJECT);
    expect(Object.keys(result)).toEqual(['project']);
    expect(result.project).toMatchObject(NEW_PROJECT);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(USER);
  });

  it('project 쿼리는 프로젝트와 그 태스크를 돌려준다', async () => {
    const { caller } = setup();
    const { project } = await caller.createProject(NEW_PROJECT);
    const { task } = await caller.create({ ...NEW_TASK, projectId: project.id });
    const result = await caller.project({ projectId: project.id });
    expect(result.project.id).toBe(project.id);
    expect(result.tasks.map((t) => t.id)).toEqual([task.id]);
  });

  it('project 쿼리에서 없는·남의 프로젝트는 PROJECT_NOT_FOUND', async () => {
    const { caller, otherCaller } = setup();
    const { project } = await otherCaller.createProject(NEW_PROJECT);
    await expectDomainError(caller.project({ projectId: MISSING_ID }), DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND);
    await expectDomainError(caller.project({ projectId: project.id }), DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND);
  });
});
