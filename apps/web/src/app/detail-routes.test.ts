import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createMemoryHistory, isNotFound } from '@tanstack/react-router';
import { type Project, type Task, type TaskScope, TRPC_ENDPOINT, taskScopeSchema, type User } from '@tooday/shared';
import * as v from 'valibot';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { matchesScope } from '@/entities/task/scope';
import { getRouter } from '@/router';

vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));
const request = vi.hoisted(() => ({ router: undefined as unknown }));
vi.mock('@tanstack/react-start', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getRouterInstance: () => request.router,
}));

const USER: User = { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', email: 'one@example.com', name: '하나' };
const PROJECT: Project = { id: 'b1d0f7a2-3c4e-4f5a-8b6c-7d8e9f0a1b2c', name: '앱', color: 'blue' };
const TASK: Task = {
  id: '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b',
  projectId: PROJECT.id,
  title: '회의',
  date: '2026-09-16',
  startAt: '09:00',
  durationMin: 30,
  status: 'todo',
  version: 1,
};
const UNKNOWN_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

const cleanups: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.unstubAllEnvs();
});

async function listen(handler: RequestListener): Promise<string> {
  const server: Server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function bffFor(user: User | null) {
  const snapshots: unknown[] = [];
  const answer = (url: URL): { status: number; body: object } => {
    if (url.pathname === `${TRPC_ENDPOINT}/auth.getCurrentUser`) return { status: 200, body: { result: { data: { user } } } };
    const input: unknown = JSON.parse(url.searchParams.get('input') ?? 'null');
    snapshots.push(input);
    const { success, output: scope } = v.safeParse(taskScopeSchema, input);
    if (!success) {
      const data = { code: 'BAD_REQUEST', httpStatus: 400, path: 'task.snapshot' };
      return { status: 400, body: { error: { message: '형식이 틀린 조회', code: -32600, data } } };
    }
    const tasks = [TASK].filter((task) => matchesScope(task, scope));
    return { status: 200, body: { result: { data: { tasks, projects: [PROJECT], cursor: 1 } } } };
  };
  const handler: RequestListener = (request, response) => {
    const { status, body } = answer(new URL(request.url ?? '/', 'http://bff'));
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  };
  return { handler, snapshots };
}

async function openPage(path: string, user: User | null = USER) {
  const { handler, snapshots } = bffFor(user);
  vi.stubEnv('BFF_INTERNAL_URL', await listen(handler));
  const router = getRouter();
  request.router = router;
  const { auth, taskCacheSession } = router.options.context;
  cleanups.push(() => Promise.all([taskCacheSession.clear(), auth.dispose()]));
  router.update({ ...router.options, history: createMemoryHistory({ initialEntries: [path] }) });
  await router.load();
  const { matches } = router.state;
  return {
    snapshots,
    async moveTo(next: string) {
      snapshots.length = 0;
      router.history.push(next);
      await router.load();
      return { asked: [...snapshots], screen: router.state.matches.at(-1) };
    },
    notFound: matches.some(({ error }) => isNotFound(error)),
    statuses: matches.map(({ status }) => status),
  };
}

describe.each([
  {
    screen: '태스크 상세',
    pathOf: (id: string) => `/tasks/${id}`,
    savedId: TASK.id,
    scopeOf: (id: string): TaskScope => ({ kind: 'task', id }),
  },
  {
    screen: '프로젝트 상세',
    pathOf: (id: string) => `/projects/${id}`,
    savedId: PROJECT.id,
    scopeOf: (id: string): TaskScope => ({ kind: 'project', projectId: id }),
  },
])('$screen 주소의 id (T245)', ({ pathOf, savedId, scopeOf }) => {
  it.each(['secret-input', savedId.replaceAll('-', ''), `${savedId}0`])(
    '형식이 틀린 id(%s)는 BFF에 조회를 보내지 않고 404다',
    async (id) => {
      const { notFound, snapshots } = await openPage(pathOf(id));
      expect(notFound).toBe(true);
      expect(snapshots).toEqual([]);
    },
  );

  it('형식이 맞고 없는 id는 조회한 뒤 404다', async () => {
    const { notFound, snapshots } = await openPage(pathOf(UNKNOWN_ID));
    expect(notFound).toBe(true);
    expect(snapshots).toContainEqual(scopeOf(UNKNOWN_ID));
  });

  it('있는 id는 화면을 연다', async () => {
    const { notFound, snapshots, statuses } = await openPage(pathOf(savedId));
    expect(notFound).toBe(false);
    expect(new Set(statuses)).toEqual(new Set(['success']));
    expect(snapshots).toContainEqual(scopeOf(savedId));
  });

  it('있는 id를 대문자로 쓴 주소는 404다', async () => {
    expect((await openPage(pathOf(savedId.toUpperCase()))).notFound).toBe(true);
  });

  it('로그인하지 않았으면 형식이 틀린 id여도 404 화면을 만들지 않는다', async () => {
    expect(await openPage(pathOf('secret-input'), null)).toMatchObject({ snapshots: [], notFound: false });
  });
});

describe('목록에서 업무 상세로 갈 때의 조회 (T387)', () => {
  it('프로젝트 화면이 받아 둔 업무는 스냅샷을 묻지 않고 연다', async () => {
    const { moveTo } = await openPage(`/projects/${PROJECT.id}`);
    const { asked, screen } = await moveTo(`/tasks/${TASK.id}`);
    expect(screen).toMatchObject({ routeId: '/_app/tasks/$taskId', status: 'success' });
    expect(asked).toEqual([]);
  });

  it('프로젝트 목록만 받아 둔 채 업무로 가면 그 업무를 묻는다', async () => {
    const { moveTo } = await openPage('/projects');
    const { asked, screen } = await moveTo(`/tasks/${TASK.id}`);
    expect(screen).toMatchObject({ routeId: '/_app/tasks/$taskId', status: 'success' });
    expect(asked).toEqual([{ kind: 'task', id: TASK.id }]);
  });
});
