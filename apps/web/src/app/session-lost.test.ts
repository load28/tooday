// @vitest-environment jsdom
import { createMemoryHistory } from '@tanstack/react-router';
import { TRPC_ENDPOINT, type User } from '@tooday/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { importOrReload } from '@/app/import-or-reload';
import { reopenPage } from '@/app/reopen-page';
import type { AuthServerCache } from '@/entities/auth/server-cache';
import { getRouter } from '@/router';

vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));
vi.mock('@/app/reopen-page', () => ({ reopenPage: vi.fn() }));
vi.mock('@/app/import-or-reload', { spy: true });

const USER: User = { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', email: 'one@example.com', name: '하나' };
const OTHER_USER: User = { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', email: 'two@example.com', name: '둘' };
const UNAUTHORIZED = { message: '로그인이 필요합니다.', code: -32001, data: { code: 'UNAUTHORIZED', httpStatus: 401 } };

const answers: Record<string, object> = {
  'task.snapshot': { tasks: [], projects: [], cursor: 1 },
  'task.projects': { projects: [] },
};

const SIGN_OUT_PATHS = ['auth.logout', 'auth.logoutAll', 'auth.deleteAccount'];

type Session = { state: 'alive' | 'signed out' | 'revoked'; user: User; signOutHeld?: Promise<void> };

function bffWith(session: Session) {
  const paths: string[] = [];
  const fetchFromBff = async (input: RequestInfo | URL) => {
    const path = new URL(String(input)).pathname.replace(`${TRPC_ENDPOINT}/`, '');
    paths.push(path);
    if (session.signOutHeld && SIGN_OUT_PATHS.includes(path)) {
      await session.signOutHeld;
      session.state = 'signed out';
      return Response.json({ result: { data: { ok: true } } });
    }
    if (path === 'auth.getCurrentUser' && session.state !== 'revoked') {
      return Response.json({ result: { data: { user: session.state === 'alive' ? session.user : null } } });
    }
    return session.state === 'alive'
      ? Response.json({ result: { data: answers[path] } })
      : Response.json({ error: UNAUTHORIZED }, { status: 401 });
  };
  return { paths, fetchFromBff };
}

const cleanups: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.mocked(reopenPage).mockClear();
  vi.mocked(importOrReload).mockClear();
});

function openBrowser(state: Session['state']) {
  const session: Session = { state, user: USER };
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
  const comeBackLater = () => {
    vi.setSystemTime(Date.now() + 16 * 60_000);
    window.dispatchEvent(new Event('visibilitychange'));
  };
  const shownUser = () => [...auth.sessionView().values()][0]?.user;
  return { router, session, open, comeBackLater, shownUser, paths, arrived: () => router.state.location.pathname };
}

it('쿠키는 남고 갱신이 401이면 확인의 답은 오류가 아니라 "없음"이다 (T292)', async () => {
  const { router, paths } = openBrowser('revoked');
  expect(await router.options.context.auth.resolveUser()).toBeNull();
  expect(paths).toEqual(['auth.getCurrentUser', 'auth.refresh']);
});

it('세션이 폐기된 쿠키를 가진 사람도 가입 화면을 열 수 있다 (T292)', async () => {
  const { open, paths, arrived } = openBrowser('revoked');
  await open('/signup');
  expect(paths).toEqual(['auth.getCurrentUser', 'auth.refresh']);
  expect(arrived()).toBe('/signup');
});

it('세션이 폐기된 쿠키로 앱 화면을 열면 로그인 화면으로 간다 (T292)', async () => {
  const { open, arrived } = openBrowser('revoked');
  await open('/projects');
  expect(arrived()).toBe('/login');
});

it('앱 화면을 쓰던 중 세션이 폐기되면 사용자 데이터를 비우고 로그인 화면으로 간다 (T292)', async () => {
  const { router, session, open, paths, arrived } = openBrowser('alive');
  await open('/projects');
  expect(arrived()).toBe('/projects');

  session.state = 'revoked';
  paths.length = 0;
  void router.navigate({ to: '/today' });
  await vi.waitFor(() => expect(arrived()).toBe('/login'));
  await vi.waitFor(() => expect(router.state.status).toBe('idle'));
  expect(paths).not.toContain('auth.getCurrentUser');
  const { auth, taskCacheSession } = router.options.context;
  expect(taskCacheSession.userId).toBeUndefined();
  expect(await auth.resolveUser()).toBeNull();
});

it('설정을 열어 둔 사이 세션이 폐기되면 돌아와 다시 확인할 때 로그인 화면으로 간다 (T292)', async () => {
  const { session, open, comeBackLater, paths, arrived } = openBrowser('alive');
  await open('/settings');

  session.state = 'revoked';
  paths.length = 0;
  comeBackLater();
  await vi.waitFor(() => expect(arrived()).toBe('/login'));
  expect(paths).toEqual(['auth.getCurrentUser', 'auth.refresh']);
});

it('설정을 열어 둔 사이 계정이 바뀐 것을 알게 된 뒤 세션이 폐기돼도 로그인 화면으로 간다 (T292)', async () => {
  const { session, open, comeBackLater, shownUser, arrived } = openBrowser('alive');
  await open('/settings');

  session.user = OTHER_USER;
  comeBackLater();
  await vi.waitFor(() => expect(shownUser()).toEqual(OTHER_USER));
  expect(arrived()).toBe('/settings');
  expect(reopenPage).toHaveBeenCalledTimes(1);

  session.state = 'revoked';
  comeBackLater();
  await vi.waitFor(() => expect(arrived()).toBe('/login'));
});

it.each([
  { action: '모든 기기에서 로그아웃', press: (auth: AuthServerCache) => auth.commands.logoutAll() },
  {
    action: '비밀번호 변경',
    press: (auth: AuthServerCache) =>
      auth.commands.changePassword({ currentPassword: '지금 비밀번호', newPassword: '새 비밀번호' }),
  },
])('다른 탭에서 로그아웃한 것을 알게 된 설정에서 누르면 로그인 화면으로 간다: $action (T292)', async ({ press }) => {
  const { router, session, open, comeBackLater, shownUser, paths, arrived } = openBrowser('alive');
  await open('/settings');

  session.state = 'signed out';
  comeBackLater();
  await vi.waitFor(() => expect(shownUser()).toBeNull());
  expect(arrived()).toBe('/settings');

  paths.length = 0;
  await expect(press(router.options.context.auth)).rejects.toThrow();
  expect(paths).toEqual([expect.stringMatching(/^auth\.(logoutAll|changePassword)$/), 'auth.refresh']);
  await vi.waitFor(() => expect(arrived()).toBe('/login'));
});

describe.each([
  { action: '로그아웃', press: (auth: AuthServerCache) => auth.commands.logout() },
  { action: '모든 기기에서 로그아웃', press: (auth: AuthServerCache) => auth.commands.logoutAll() },
  { action: '계정 삭제', press: (auth: AuthServerCache) => auth.commands.deleteAccount({ password: '지금 비밀번호' }) },
])('$action: 답이 왔을 때 어디에 있든 로그인 화면으로 간다 (T321)', ({ press }) => {
  async function pressInSettings() {
    const browser = openBrowser('alive');
    const answer = Promise.withResolvers<void>();
    browser.session.signOutHeld = answer.promise;
    await browser.open('/settings');
    const { auth, taskCacheSession } = browser.router.options.context;
    const signingOut = press(auth);
    return {
      ...browser,
      async answerAndExpectLogin() {
        answer.resolve();
        await signingOut;
        await vi.waitFor(() => expect(browser.router.state).toMatchObject({ status: 'idle', location: { pathname: '/login' } }));
        expect(taskCacheSession.userId).toBeUndefined();
        expect(await auth.resolveUser()).toBeNull();
      },
    };
  }

  it('설정에 그대로 있을 때', async () => {
    const { router, answerAndExpectLogin } = await pressInSettings();
    await answerAndExpectLogin();
    expect(router.history.length).toBe(2);
  });

  it.each(['/today', '/projects'] as const)('%s로 떠난 뒤', async (to) => {
    const { router, arrived, answerAndExpectLogin } = await pressInSettings();
    await router.navigate({ to });
    expect(arrived()).toBe(to);
    await answerAndExpectLogin();
    expect(router.history.length).toBe(3);
  });

  it('다른 화면이 열리는 중일 때', async () => {
    const { router, answerAndExpectLogin } = await pressInSettings();
    void router.navigate({ to: '/projects' });
    await answerAndExpectLogin();
  });
});

it('첫 주소를 열면 사용자를 확인하는 동안 앱 화면의 코드를 받기 시작한다 (T354)', async () => {
  const { router, paths, arrived } = openBrowser('alive');
  const { context } = router.options;
  const askedBefore: string[][] = [];
  const prefetchSignedInCode = () => void askedBefore.push([...paths]);
  router.update({
    ...router.options,
    context: { ...context, prefetchSignedInCode },
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  await router.load();
  expect(askedBefore).toEqual([[]]);
  expect(arrived()).toBe('/today');
});

it('화면의 코드를 기다리는 사이 로그인 화면으로 나갔으면 기다림이 취소되고 업무 캐시를 만들지 않는다 (T354)', async () => {
  const code = Promise.withResolvers<void>();
  const load = vi.mocked(importOrReload).mockImplementationOnce(async (importCode) => {
    await code.promise;
    return importCode();
  });
  const { router, open, arrived } = openBrowser('alive');
  const { auth, taskCacheSession, endSession } = router.options.context;
  void open('/projects');
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));

  await endSession();
  await router.navigate({ to: '/login' });
  expect(load.mock.lastCall?.[1]?.aborted).toBe(true);
  code.resolve();
  await load.mock.results[0]?.value;
  await auth.sessionView().preload();
  await new Promise((resolve) => setTimeout(resolve));
  expect(arrived()).toBe('/login');
  expect(taskCacheSession.userId).toBeUndefined();
});
