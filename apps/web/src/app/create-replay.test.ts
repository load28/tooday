import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { APP_ERROR_CODES, type AppErrorCode, type Project, type Task } from '@tooday/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { retryIdempotent } from '@/app/idempotent-retry';
import { createTestTrpc } from '@/app/trpc.fixture';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import type { TaskTransport } from '@/entities/task/ports';
import { createTaskServerCache, type TaskServerCache } from '@/entities/task/server-cache';
import { appErrorCodeOf } from '@/shared/trpc-error';

vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));

type Answer = { status: number; body: unknown };

const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const;
const draft = { id: 't1', projectId: null, title: '회의', date: '2026-09-16', startAt: '09:00', durationMin: 30 } as const;
const task: Task = { ...draft, status: 'todo', version: 1 };
const project: Project = { id: 'p1', name: '앱', color: 'blue' };

const success = (data: unknown): Answer => ({ status: 200, body: { result: { data } } });
const notFound = (appCode: AppErrorCode): Answer => ({
  status: 404,
  body: { error: { message: '찾을 수 없습니다.', code: -32004, data: { code: 'NOT_FOUND', httpStatus: 404, appCode } } },
});

const servers: Server[] = [];
const caches: TaskServerCache[] = [];

async function close(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

async function openAfterLostAnswer(replay: Answer) {
  const requests: string[] = [];
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    requests.push(body);
    if (requests.length === 1) {
      request.socket.destroy();
      return;
    }
    response.writeHead(replay.status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(replay.body));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  vi.stubEnv('BFF_INTERNAL_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);

  const rpc = createTestTrpc().rpcFor('u1');
  const changes = vi.fn<TaskTransport['changes']>(async () => ({ tasks: [], projects: [], cursor: 1, hasMore: false }));
  const transport: TaskTransport = {
    snapshot: async () => ({ tasks: [], projects: [], cursor: 1 }),
    changes,
    update: (input, signal) => rpc.task.update.mutate(input, { signal }),
    create: (input, signal) => retryIdempotent(() => rpc.task.create.mutate(input, { signal }), { signal, baseDelayMs: 1 }),
    remove: (id, signal) => rpc.task.delete.mutate({ id }, { signal }),
    createProject: (input, signal) =>
      retryIdempotent(() => rpc.task.createProject.mutate(input, { signal }), { signal, baseDelayMs: 1 }),
    subscribe: () => () => {},
    summaries: async () => ({ projects: [] }),
    insights: async () => EMPTY_INSIGHTS,
  };
  const cache = createTaskServerCache('u1', transport, { realtime: false });
  caches.push(cache);
  await cache.preload(week);
  return { cache, changes, requests };
}

const shown = (cache: TaskServerCache) => ({
  tasks: cache.taskView(week).toArray.map(({ id }) => id),
  projects: cache.projectView().toArray.map(({ id }) => id),
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(caches.splice(0).map((cache) => cache.dispose()));
  await Promise.all(servers.splice(0).map(close));
});

describe('답을 잃은 생성을 같은 id로 다시 보냈을 때 (T276)', () => {
  it('업무가 살아 있으면 화면의 데이터에 하나 생긴다', async () => {
    const { cache, requests } = await openAfterLostAnswer(success({ task }));
    await expect(cache.commands.createTask(draft)).resolves.toEqual(task);
    expect(requests).toEqual([JSON.stringify(draft), JSON.stringify(draft)]);
    expect(shown(cache)).toEqual({ tasks: ['t1'], projects: [] });
  });

  it('저장된 날이 다시 보낸 날과 다르면 화면의 데이터는 저장된 날을 따른다 (T358)', async () => {
    const saved = { ...task, date: '2026-09-15' };
    const { cache } = await openAfterLostAnswer(success({ task: saved }));
    await expect(cache.commands.createTask(draft)).resolves.toEqual(saved);
    expect(cache.taskView(week).toArray).toMatchObject([saved]);
  });

  it('업무가 그 사이 지워졌으면 더 보내지 않고 실패하며, 삭제를 받기 전에도 뒤에도 생기지 않는다', async () => {
    const { cache, changes, requests } = await openAfterLostAnswer(notFound(APP_ERROR_CODES.TASK_NOT_FOUND));
    const error = await cache.commands.createTask(draft).catch((thrown: unknown) => thrown);
    expect(appErrorCodeOf(error)).toBe(APP_ERROR_CODES.TASK_NOT_FOUND);
    expect(requests).toEqual([JSON.stringify(draft), JSON.stringify(draft)]);
    expect(shown(cache)).toEqual({ tasks: [], projects: [] });

    changes.mockResolvedValueOnce({
      tasks: [{ ...task, version: 2, syncSeq: 3, deleted: true }],
      projects: [],
      cursor: 3,
      hasMore: false,
    });
    await cache.pull();
    expect(changes).toHaveBeenCalledTimes(1);
    expect(shown(cache)).toEqual({ tasks: [], projects: [] });
  });

  it('프로젝트가 살아 있으면 화면의 데이터에 하나 생긴다', async () => {
    const { cache, requests } = await openAfterLostAnswer(success({ project, syncSeq: 2 }));
    await expect(cache.commands.createProject(project)).resolves.toEqual(project);
    expect(requests).toEqual([JSON.stringify(project), JSON.stringify(project)]);
    expect(shown(cache)).toEqual({ tasks: [], projects: ['p1'] });
  });

  it('프로젝트의 id로 답할 수 없다는 404면 더 보내지 않고 실패하며 생기지 않는다', async () => {
    const { cache, requests } = await openAfterLostAnswer(notFound(APP_ERROR_CODES.PROJECT_NOT_FOUND));
    const error = await cache.commands.createProject(project).catch((thrown: unknown) => thrown);
    expect(appErrorCodeOf(error)).toBe(APP_ERROR_CODES.PROJECT_NOT_FOUND);
    expect(requests).toEqual([JSON.stringify(project), JSON.stringify(project)]);
    expect(shown(cache)).toEqual({ tasks: [], projects: [] });
  });
});
