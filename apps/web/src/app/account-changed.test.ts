// @vitest-environment jsdom
import { createMemoryHistory } from '@tanstack/react-router';
import {
  ACCOUNT_PARAM,
  accountTag,
  SYNC_ACCOUNT_CHANGED_EVENT,
  SYNC_EVENTS_PATH,
  TRPC_ENDPOINT,
  type User,
} from '@tooday/shared';
import { afterEach, expect, it, vi } from 'vitest';
import { reopenPage } from '@/app/reopen-page';
import type { AuthServerCache } from '@/entities/auth/server-cache';
import { getRouter } from '@/router';

vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));
vi.mock('@/app/reopen-page', () => ({ reopenPage: vi.fn() }));

const USER: User = { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', email: 'one@example.com', name: '하나' };
const OTHER_USER: User = { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', email: 'two@example.com', name: '둘' };
const CREDENTIALS = { email: USER.email, password: crypto.randomUUID() };
const NEW_TASK = {
  id: '9b2f7c1e-0d6a-4c55-8f0e-2a4f5b6c7d8e',
  title: '회의',
  projectId: null,
  date: '2026-12-23',
  startAt: '09:00',
  durationMin: 30,
};
const ACCOUNT_CHANGED = {
  message: '다른 계정으로 로그인되어 있습니다.',
  code: -32009,
  data: { code: 'CONFLICT', httpStatus: 409, appCode: 'ACCOUNT_CHANGED' },
};
const USER_PROCEDURES = ['auth.getCurrentUser', 'auth.login', 'auth.signup'];

type StatedRequest = { name: string; account: string | null };

const answers: Record<string, object> = {
  'task.snapshot': { tasks: [], projects: [], cursor: 1 },
  'task.changes': { tasks: [], projects: [], cursor: 1, hasMore: false },
  'task.projects': { projects: [] },
  'task.create': { task: { ...NEW_TASK, status: 'todo', version: 1 } },
  'auth.logoutAll': { ok: true },
};

const cleanups: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.unstubAllGlobals();
  vi.mocked(reopenPage).mockClear();
});

async function openTab(path: string, signedInAs: User | null = USER) {
  const cookie = { user: signedInAs };
  const requests: StatedRequest[] = [];
  const sources: EventTarget[] = [];
  const note = (address: string) => {
    const url = new URL(address);
    const request = { name: url.pathname.replace(`${TRPC_ENDPOINT}/`, ''), account: url.searchParams.get(ACCOUNT_PARAM) };
    requests.push(request);
    return request;
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const { name, account } = note(String(input));
      if (USER_PROCEDURES.includes(name)) return Response.json({ result: { data: { user: cookie.user } } });
      if (account !== accountTag(cookie.user?.id ?? '')) {
        return Response.json({ error: ACCOUNT_CHANGED }, { status: 409 });
      }
      return Response.json({ result: { data: answers[name] } });
    }),
  );
  vi.stubGlobal(
    'EventSource',
    class extends EventTarget {
      constructor(url: string) {
        super();
        note(url);
        sources.push(this);
      }
      close() {}
    },
  );
  const router = getRouter();
  const { auth, taskCacheSession } = router.options.context;
  cleanups.push(() => Promise.all([taskCacheSession.clear(), auth.dispose()]));
  router.update({ ...router.options, history: createMemoryHistory({ initialEntries: [path] }) });
  await router.load();
  const save = () => taskCacheSession.get(USER.id).commands.createTask(NEW_TASK);
  const names = () => requests.map(({ name }) => name);
  return { router, cookie, requests, names, sources, save, auth };
}

const statedAccounts = (requests: StatedRequest[]) =>
  new Set(requests.filter(({ name }) => !USER_PROCEDURES.includes(name)).map(({ account }) => account));

it('업무 요청과 변경 신호는 모두 화면의 계정을 밝힌다', async () => {
  const { save, names, requests } = await openTab('/projects');
  await save();
  await vi.waitFor(() => expect(names()).toEqual(expect.arrayContaining(['task.create', 'task.changes', SYNC_EVENTS_PATH])));
  expect(statedAccounts(requests)).toEqual(new Set([accountTag(USER.id)]));
  expect(reopenPage).not.toHaveBeenCalled();
});

it.each<{ how: string; enter: (auth: AuthServerCache) => Promise<User> }>([
  { how: '로그인', enter: (auth) => auth.commands.login(CREDENTIALS) },
  { how: '가입', enter: (auth) => auth.commands.signup({ ...CREDENTIALS, name: USER.name, signupKey: crypto.randomUUID() }) },
])('$how한 직후의 요청은 들어온 계정을 밝히고, 화면을 새로 열지 않는다', async ({ enter }) => {
  const { router, cookie, auth, names, requests } = await openTab('/login', null);
  expect(router.state.location.pathname).toBe('/login');
  cookie.user = USER;
  await enter(auth);
  await router.navigate({ to: '/projects' });
  await vi.waitFor(() => expect(names()).toEqual(expect.arrayContaining(['task.changes', SYNC_EVENTS_PATH])));
  expect(statedAccounts(requests)).toEqual(new Set([accountTag(USER.id)]));
  expect(reopenPage).not.toHaveBeenCalled();
});

it('다른 탭이 계정을 바꾼 뒤의 저장은 다시 보내지 않고, 로그인 화면 대신 화면을 새로 연다', async () => {
  const { router, cookie, save, names, requests } = await openTab('/projects');
  await vi.waitFor(() => expect(names()).toContain('task.changes'));
  cookie.user = OTHER_USER;
  requests.length = 0;
  await expect(save()).rejects.toMatchObject({ data: { appCode: 'ACCOUNT_CHANGED' } });
  expect(names()).toEqual(['task.create']);
  expect(reopenPage).toHaveBeenCalledTimes(1);
  expect(router.state.location.pathname).toBe('/projects');
});

it('변경 신호가 계정이 바뀌었다고 하면 화면을 새로 연다', async () => {
  const { sources, names } = await openTab('/projects');
  await vi.waitFor(() => expect(names()).toContain(SYNC_EVENTS_PATH));
  sources.at(-1)?.dispatchEvent(new Event(SYNC_ACCOUNT_CHANGED_EVENT));
  expect(reopenPage).toHaveBeenCalledTimes(1);
});

it('다른 탭이 계정을 바꾼 뒤의 모든 기기 로그아웃은 새 계정에 닿지 않고, 이 탭의 세션도 그대로 둔다', async () => {
  const { cookie, auth, requests } = await openTab('/settings');
  cookie.user = OTHER_USER;
  requests.length = 0;
  await expect(auth.commands.logoutAll()).rejects.toMatchObject({ data: { appCode: 'ACCOUNT_CHANGED' } });
  expect(requests).toEqual([{ name: 'auth.logoutAll', account: accountTag(USER.id) }]);
  expect(auth.hasUser()).toBe(true);
  expect(reopenPage).toHaveBeenCalledTimes(1);
});
