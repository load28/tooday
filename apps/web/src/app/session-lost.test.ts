// @vitest-environment jsdom
import { createMemoryHistory } from '@tanstack/react-router';
import { TRPC_ENDPOINT, type User } from '@tooday/shared';
import { afterEach, expect, it, vi } from 'vitest';
import { getRouter } from '@/router';

vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));

const USER: User = { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', email: 'one@example.com', name: '하나' };
const UNAUTHORIZED = { message: '로그인이 필요합니다.', code: -32001, data: { code: 'UNAUTHORIZED', httpStatus: 401 } };

const answers: Record<string, object> = {
  'auth.getCurrentUser': { user: USER },
  'task.snapshot': { tasks: [], projects: [], cursor: 1 },
  'task.projects': { projects: [] },
};

function bffWith(session: { alive: boolean }) {
  const paths: string[] = [];
  const fetchFromBff = async (input: RequestInfo | URL) => {
    const path = new URL(String(input)).pathname.replace(`${TRPC_ENDPOINT}/`, '');
    paths.push(path);
    return session.alive
      ? Response.json({ result: { data: answers[path] } })
      : Response.json({ error: UNAUTHORIZED }, { status: 401 });
  };
  return { paths, fetchFromBff };
}

const cleanups: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.unstubAllGlobals();
});

function openBrowser(session: { alive: boolean }) {
  const { paths, fetchFromBff } = bffWith(session);
  vi.stubGlobal('fetch', vi.fn(fetchFromBff));
  vi.stubGlobal(
    'EventSource',
    class extends EventTarget {
      close() {}
    },
  );
  const router = getRouter();
  const { auth, taskCacheSession } = router.options.context;
  cleanups.push(() => Promise.all([taskCacheSession.clear(), auth.dispose()]));
  const open = async (path: string) => {
    router.update({ ...router.options, history: createMemoryHistory({ initialEntries: [path] }) });
    await router.load();
  };
  return { router, open, paths, arrived: () => router.state.location.pathname };
}

it('쿠키는 남고 갱신이 401이면 확인의 답은 오류가 아니라 "없음"이다 (T292)', async () => {
  const { router, paths } = openBrowser({ alive: false });
  expect(await router.options.context.auth.resolveUser()).toBeNull();
  expect(paths).toEqual(['auth.getCurrentUser', 'auth.refresh']);
});

it('세션이 폐기된 쿠키를 가진 사람도 가입 화면을 열 수 있다 (T292)', async () => {
  const { open, paths, arrived } = openBrowser({ alive: false });
  await open('/signup');
  expect(paths).toEqual(['auth.getCurrentUser', 'auth.refresh']);
  expect(arrived()).toBe('/signup');
});

it('세션이 폐기된 쿠키로 앱 화면을 열면 로그인 화면으로 간다 (T292)', async () => {
  const { open, arrived } = openBrowser({ alive: false });
  await open('/projects');
  expect(arrived()).toBe('/login');
});

it('앱 화면을 쓰던 중 세션이 폐기되면 사용자 데이터를 비우고 로그인 화면으로 간다 (T292)', async () => {
  const session = { alive: true };
  const { router, open, arrived } = openBrowser(session);
  await open('/projects');
  expect(arrived()).toBe('/projects');

  session.alive = false;
  void router.navigate({ to: '/today' });
  await vi.waitFor(() => expect(arrived()).toBe('/login'));
  await vi.waitFor(() => expect(router.state.status).toBe('idle'));
  const { auth, taskCacheSession } = router.options.context;
  expect(taskCacheSession.userId).toBeUndefined();
  expect(await auth.resolveUser()).toBeNull();
});
