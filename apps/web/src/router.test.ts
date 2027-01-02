import { inspect } from 'node:util';
import { ACCOUNT_PARAM } from '@tooday/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { importOrReload } from '@/app/import-or-reload';
import { IOS_NATIVE_EVENT } from '@/app/native-bridge/transport';
import { currentNativeTabBarHeight, resetNativeTabBarHeight } from '@/app/native-tabs';
import { announceCookiesChanged } from '@/app/session-cookies';
import { getRouter } from '@/router';
import { registerOpenSheet } from '@/shared/ui/open-sheets';

vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));
vi.mock('@/app/import-or-reload', { spy: true });

afterEach(() => {
  vi.unstubAllGlobals();
});

const frame: { window?: unknown; postMessage: () => void; addEventListener: () => void; removeEventListener: () => void } = {
  postMessage: vi.fn(),
  addEventListener: () => {},
  removeEventListener: () => {},
};
frame.window = frame;

it('서버가 넘긴 상태가 스키마에 맞지 않으면 값 없이 칸과 규칙만 알린다 (T240)', async () => {
  const { hydrate } = getRouter().options;
  const hydrating = Promise.resolve().then(() => hydrate?.({ taskData: null, auth: 'mark-auth' } as never));
  const error: unknown = await hydrating.catch((reason: unknown) => reason);

  expect(error).toHaveProperty('message', expect.stringMatching(/^hydration 스키마에 맞지 않습니다: auth: /));
  expect(inspect(error, { depth: null, showHidden: true })).not.toContain('mark-');
});

it('서버에서는 window를 건드리지 않고 연결을 browser로 둔다 (T423)', async () => {
  expect(typeof window).toBe('undefined');

  await expect(getRouter().options.context.nativeConnection).resolves.toEqual({ kind: 'browser' });
});

it.each([
  {
    when: 'window.tooday를 읽으면 던진다',
    define: {
      get: () => {
        throw new DOMException('Blocked', 'SecurityError');
      },
    },
  },
  { when: 'window.tooday가 이름으로 잡힌 프레임이다', define: { get: () => frame } },
])('브라우저에서 판별이 막혀도 라우터를 만들고 연결은 browser다: $when (T423)', async ({ define }) => {
  const host = Object.defineProperty(
    Object.assign(new EventTarget(), { localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } }),
    'tooday',
    define,
  );
  vi.stubGlobal('window', host);

  const router = getRouter();

  await expect(router.options.context.nativeConnection).resolves.toEqual({ kind: 'browser' });
  expect(frame.postMessage).not.toHaveBeenCalled();
});

it('브라우저에서는 라우터를 만들 때 바로 initialize를 보내고, 답을 연결로 넘긴다 (T423)', async () => {
  const postMessage = vi.fn<(text: string) => void>();
  const host = Object.assign(new EventTarget(), {
    webkit: { messageHandlers: { tooday: { postMessage } } },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  });
  vi.stubGlobal('window', host);

  const { nativeConnection } = getRouter().options.context;

  expect(postMessage).toHaveBeenCalledOnce();
  const { id } = JSON.parse(postMessage.mock.calls[0]?.[0] ?? '');
  const result = { protocol: 1, capabilities: ['session.renew'] };
  host.dispatchEvent(new CustomEvent(IOS_NATIVE_EVENT, { detail: JSON.stringify({ jsonrpc: '2.0', id, result }) }));
  await expect(nativeConnection).resolves.toMatchObject({ kind: 'app', capabilities: new Set(['session.renew']) });
});

it('라우터 문맥의 세션 잇기는 라우터가 연 연결로 session.renew를 묻는다 (T432)', async () => {
  const postMessage = vi.fn<(text: string) => void>();
  const host = Object.assign(new EventTarget(), {
    webkit: { messageHandlers: { tooday: { postMessage } } },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  });
  vi.stubGlobal('window', host);
  const reply = (index: number, result: object) => {
    const { id } = JSON.parse(postMessage.mock.calls[index]?.[0] ?? '');
    host.dispatchEvent(new CustomEvent(IOS_NATIVE_EVENT, { detail: JSON.stringify({ jsonrpc: '2.0', id, result }) }));
  };

  const { reconnectSession } = getRouter().options.context;
  reply(0, { protocol: 1, capabilities: ['session.renew'] });
  const reconnecting = reconnectSession();
  await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(2));
  expect(JSON.parse(postMessage.mock.calls[1]?.[0] ?? '')).toMatchObject({ method: 'session.renew' });
  reply(1, { status: 'renewed' });
  await expect(reconnecting).resolves.toBe('renewed');
});

it('앱에서 계정을 지우면 웹 세션과 사용자 데이터를 비우고, 비밀번호를 바꾸면 그대로 둔다 (T463)', async () => {
  const postMessage = vi.fn<(text: string) => void>();
  const host = Object.assign(new EventTarget(), {
    webkit: { messageHandlers: { tooday: { postMessage } } },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  });
  vi.stubGlobal('window', host);
  const reply = (index: number, result: object) => {
    const { id } = JSON.parse(postMessage.mock.calls[index]?.[0] ?? '');
    host.dispatchEvent(new CustomEvent(IOS_NATIVE_EVENT, { detail: JSON.stringify({ jsonrpc: '2.0', id, result }) }));
  };
  const { auth, openAccountScreen } = getRouter().options.context;
  auth.hydrate({ rows: [{ id: 'current', user: { id: 'u1', email: 'a@b.co', name: '하나' } }], updatedAt: 1 });
  reply(0, { protocol: 1, capabilities: ['account.open'] });

  const changing = openAccountScreen('change-password');
  await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(2));
  expect(JSON.parse(postMessage.mock.calls[1]?.[0] ?? '')).toMatchObject({
    method: 'account.open',
    params: { screen: 'change-password' },
  });
  reply(1, { status: 'completed' });
  await expect(changing).resolves.toBe('completed');
  expect(auth.hasUser()).toBe(true);

  const deleting = openAccountScreen('delete-account');
  await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(3));
  reply(2, { status: 'cancelled' });
  await expect(deleting).resolves.toBe('cancelled');
  expect(auth.hasUser()).toBe(true);

  const deleted = openAccountScreen('delete-account');
  await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(4));
  reply(3, { status: 'completed' });
  await expect(deleted).resolves.toBe('completed');
  expect(auth.hasUser()).toBe(false);
});

it('쿠키가 바뀌면 앱에 cookies.changed를 알린다 (T457)', async () => {
  const postMessage = vi.fn<(text: string) => void>();
  const host = Object.assign(new EventTarget(), {
    webkit: { messageHandlers: { tooday: { postMessage } } },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  });
  vi.stubGlobal('window', host);
  const { nativeConnection } = getRouter().options.context;
  const { id } = JSON.parse(postMessage.mock.calls[0]?.[0] ?? '');
  host.dispatchEvent(
    new CustomEvent(IOS_NATIVE_EVENT, {
      detail: JSON.stringify({ jsonrpc: '2.0', id, result: { protocol: 1, capabilities: [] } }),
    }),
  );
  await nativeConnection;
  announceCookiesChanged();
  await vi.waitFor(() => expect(postMessage.mock.calls.map(([text]) => JSON.parse(text).method)).toContain('cookies.changed'));
  const event = JSON.parse(postMessage.mock.calls.at(-1)?.[0] ?? '');
  expect(event).toEqual({ jsonrpc: '2.0', method: 'cookies.changed', params: {} });
});

it('앱이 누른 탭으로 가고, 이미 그 탭의 첫 화면이면 가지 않는다 (T475)', async () => {
  const postMessage = vi.fn<(text: string) => void>();
  const host = Object.assign(new EventTarget(), {
    webkit: { messageHandlers: { tooday: { postMessage } } },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  });
  vi.stubGlobal('window', host);
  const router = getRouter();
  const navigate = vi.spyOn(router, 'navigate').mockResolvedValue();
  const at = (pathname: string) => {
    router.latestLocation = { pathname } as typeof router.latestLocation;
  };
  at('/today');
  const { id } = JSON.parse(postMessage.mock.calls[0]?.[0] ?? '');
  const send = (message: unknown) => host.dispatchEvent(new CustomEvent(IOS_NATIVE_EVENT, { detail: JSON.stringify(message) }));
  send({ jsonrpc: '2.0', id, result: { protocol: 1, capabilities: [] } });
  await router.options.context.nativeConnection;
  await Promise.resolve();

  send({ jsonrpc: '2.0', method: 'tab.selected', params: { tab: 'projects' } });
  expect(navigate).toHaveBeenLastCalledWith({ to: '/projects' });

  at('/projects');
  send({ jsonrpc: '2.0', method: 'tab.selected', params: { tab: 'projects' } });
  expect(navigate).toHaveBeenCalledTimes(1);
});

it('연결 답에 실린 첫 탭바 높이를 빈칸에 쓴다 (T475)', async () => {
  const postMessage = vi.fn<(text: string) => void>();
  const host = Object.assign(new EventTarget(), {
    webkit: { messageHandlers: { tooday: { postMessage } } },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  });
  vi.stubGlobal('window', host);
  const router = getRouter();
  const { id } = JSON.parse(postMessage.mock.calls[0]?.[0] ?? '');
  host.dispatchEvent(
    new CustomEvent(IOS_NATIVE_EVENT, {
      detail: JSON.stringify({ jsonrpc: '2.0', id, result: { protocol: 1, capabilities: [], tabBarHeight: 83 } }),
    }),
  );
  await router.options.context.nativeConnection;
  await Promise.resolve();

  expect(currentNativeTabBarHeight()).toBe(83);
  resetNativeTabBarHeight();
});

it('앱의 뒤로 가기는 열린 시트를 먼저 닫고, 없으면 돌아갈 화면으로 간다 (T476)', async () => {
  const postMessage = vi.fn<(text: string) => void>();
  const host = Object.assign(new EventTarget(), {
    webkit: { messageHandlers: { tooday: { postMessage } } },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  });
  vi.stubGlobal('window', host);
  const router = getRouter();
  const history = { canGoBack: vi.fn(() => true), back: vi.fn() };
  Object.assign(router, { history });
  const { id } = JSON.parse(postMessage.mock.calls[0]?.[0] ?? '');
  const send = (message: unknown) => host.dispatchEvent(new CustomEvent(IOS_NATIVE_EVENT, { detail: JSON.stringify(message) }));
  send({ jsonrpc: '2.0', id, result: { protocol: 1, capabilities: [] } });
  await router.options.context.nativeConnection;
  await Promise.resolve();
  const closeSheet = vi.fn();
  const unregister = registerOpenSheet(closeSheet);

  send({ jsonrpc: '2.0', method: 'back.pressed', params: {} });
  expect(closeSheet).toHaveBeenCalledOnce();
  expect(history.back).not.toHaveBeenCalled();

  unregister();
  send({ jsonrpc: '2.0', method: 'back.pressed', params: {} });
  expect(history.back).toHaveBeenCalledOnce();
});

it('화면이 준 가입 키를 바꾸지 않고 BFF에 보낸다 (T280)', async () => {
  const user = { id: 'u1', email: 'a@b.co', name: '홍 길동' };
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    Response.json({ result: { data: { user } } }),
  );
  vi.stubGlobal('fetch', fetchMock);
  const input = { email: user.email, name: user.name, password: 'password123', signupKey: crypto.randomUUID() };

  await getRouter().options.context.auth.commands.signup(input);

  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0] ?? [];
  expect(String(url)).toMatch(/\/auth\.signup$/);
  expect(JSON.parse(String(init?.body))).toEqual(input);
});

it.each([
  { answers: '503', check: 503, refresh: undefined },
  { answers: '401 뒤 갱신이 503', check: 401, refresh: 503 },
  { answers: '401 뒤 갱신이 429', check: 401, refresh: 429 },
])('세션을 알 수 없으면 현재 사용자를 없음으로 답하지 않는다: $answers (T293)', async ({ check, refresh }) => {
  const code = check === 503 ? 'SERVICE_UNAVAILABLE' : 'UNAUTHORIZED';
  const failure = { error: { message: '실패', code: -32_001, data: { code, httpStatus: check } } };
  const refreshes: string[] = [];
  vi.stubGlobal('window', { localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    if (!String(input).includes('auth.refresh')) return Response.json(failure, { status: check });
    refreshes.push(String(input));
    return Response.json({}, { status: refresh });
  });
  const { auth } = getRouter().options.context;
  await expect(auth.resolveUser()).rejects.toThrow(check === 503 ? '실패' : 'fetch failed');
  expect(refreshes).toHaveLength(check === 503 ? 0 : 1);
  await auth.dispose();
});

it.each([
  { when: '세션 확인이 503', first: 503, refresh: 200 },
  { when: '액세스가 만료되고 갱신이 503', first: 401, refresh: 503 },
  { when: '액세스가 만료되고 갱신이 429', first: 401, refresh: 429 },
])('id로 멱등한 생성과 삭제만 세 번까지 보내고 나머지 쓰기는 한 번만 보낸다: $when (T293)', async ({ first, refresh }) => {
  const week = { kind: 'range', from: '2026-12-21', to: '2026-12-27' } as const;
  const draft = { id: 't2', projectId: null, title: '회의', date: '2026-12-23', startAt: '09:00', durationMin: 30 } as const;
  const task = { ...draft, id: 't1', status: 'todo', version: 1 };
  const failure = { error: { message: '실패', code: -32_603, data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: first } } };
  const sent: Record<string, number> = {};
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const procedure = new URL(String(input)).pathname.split('/').at(-1) ?? '';
    if (procedure === 'task.snapshot') return Response.json({ result: { data: { tasks: [task], projects: [], cursor: 1 } } });
    if (procedure === 'auth.refresh') return Response.json({}, { status: refresh });
    sent[procedure] = (sent[procedure] ?? 0) + 1;
    return Response.json(failure, { status: first });
  });
  const { auth, taskCacheSession, loadSignedInCode } = getRouter().options.context;
  await loadSignedInCode();
  const { commands, preload } = taskCacheSession.get('u1');
  await preload(week);
  vi.stubGlobal('window', { localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } });
  vi.useFakeTimers();

  const writes = Promise.allSettled([
    commands.createTask(draft),
    commands.createProject({ id: 'p1', name: '앱', color: 'blue' }),
    commands.renameTask({ taskId: 't1', title: '새 이름' }),
    commands.deleteTask({ taskId: 't1' }),
    auth.commands.changePassword({ currentPassword: 'before', newPassword: 'after' }),
    auth.commands.logoutAll(),
    auth.commands.deleteAccount({ password: 'before' }),
  ]);
  await vi.advanceTimersByTimeAsync(5_000);

  expect((await writes).map(({ status }) => status)).toEqual(Array(7).fill('rejected'));
  expect(sent).toEqual({
    'task.create': 3,
    'task.createProject': 3,
    'task.update': 1,
    'task.delete': 3,
    'auth.changePassword': 1,
    'auth.logoutAll': 1,
    'auth.deleteAccount': 1,
  });
  vi.useRealTimers();
  await taskCacheSession.clear();
  await auth.dispose();
});

describe('첫 답을 잃은 삭제 (T317)', () => {
  const week = { kind: 'range', from: '2026-12-21', to: '2026-12-27' } as const;
  const task = {
    id: 't1',
    projectId: null,
    title: '회의',
    date: '2026-12-23',
    startAt: '09:00',
    durationMin: 30,
    status: 'todo',
    version: 1,
  };

  async function loseFirstAnswer() {
    const sent: unknown[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      init?.signal?.throwIfAborted();
      if (!String(input).includes('task.delete'))
        return Response.json({ result: { data: { tasks: [task], projects: [], cursor: 1 } } });
      sent.push(JSON.parse(String(init?.body)));
      if (sent.length === 1) throw new TypeError('Failed to fetch');
      return Response.json({ result: { data: { id: task.id } } });
    });
    const { auth, taskCacheSession, loadSignedInCode } = getRouter().options.context;
    await loadSignedInCode();
    const data = taskCacheSession.get('u1');
    await data.preload(week);
    vi.useFakeTimers();
    const deleting = Promise.allSettled([data.commands.deleteTask({ taskId: task.id })]);
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([{ id: task.id }]);
    const close = async () => {
      vi.useRealTimers();
      await taskCacheSession.clear();
      await auth.dispose();
    };
    return { sent, data, deleting, switchAccount: () => taskCacheSession.get('u2'), close };
  }

  it('다시 보내 성공으로 끝나고 업무가 화면에서 빠진다', async () => {
    const { sent, data, deleting, close } = await loseFirstAnswer();
    expect(data.taskView(week).size).toBe(1);
    await vi.advanceTimersByTimeAsync(300);

    expect(await deleting).toEqual([{ status: 'fulfilled', value: undefined }]);
    expect(sent).toEqual([{ id: task.id }, { id: task.id }]);
    expect(data.taskView(week).size).toBe(0);
    await close();
  });

  it('기다리는 사이 계정이 바뀌면 다시 보내지 않는다', async () => {
    const { sent, deleting, switchAccount, close } = await loseFirstAnswer();
    switchAccount();
    await vi.advanceTimersByTimeAsync(5_000);

    expect(await deleting).toMatchObject([{ status: 'rejected' }]);
    expect(sent).toHaveLength(1);
    await close();
  });
});

it('서버가 여러 사람의 화면을 함께 그려도 요청은 저마다 자기 계정을 밝힌다 (T297)', async () => {
  const accountByDate: Record<string, string | null> = {};
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const { searchParams } = new URL(String(input));
    const { from } = JSON.parse(searchParams.get('input') ?? '{}') as { from?: string };
    if (from) accountByDate[from] = searchParams.get(ACCOUNT_PARAM);
    return Response.json({ result: { data: { tasks: [], projects: [], cursor: 1 } } });
  });
  const day = (date: string) => ({ kind: 'range', from: date, to: date }) as const;
  const contexts = [getRouter(), getRouter()].map(({ options }) => options.context);
  await Promise.all(contexts.map(({ loadSignedInCode }) => loadSignedInCode()));
  const sessions = contexts.map(({ taskCacheSession }) => taskCacheSession);
  const [first, second] = [sessions[0]?.get('u1'), sessions[1]?.get('u2')];

  await Promise.all([first?.preload(day('2026-12-21')), second?.preload(day('2026-12-22'))]);
  await first?.preload(day('2026-12-23'));

  expect(accountByDate).toEqual({ '2026-12-21': 'u1', '2026-12-22': 'u2', '2026-12-23': 'u1' });
  for (const session of sessions) await session.clear();
});

it('서버가 그린 화면을 이어받은 브라우저도 업무 요청에 그 계정을 밝힌다 (T297)', async () => {
  const accounts: (string | null)[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    accounts.push(new URL(String(input)).searchParams.get(ACCOUNT_PARAM));
    return Response.json({ result: { data: { tasks: [], projects: [], cursor: 1 } } });
  });
  const { hydrate, context } = getRouter().options;
  const user = { id: 'u1', email: 'a@b.co', name: '홍 길동' };
  const taskData = { userId: user.id, cursor: 1, tasks: [], projects: [], scopes: [] };
  await hydrate?.({ taskData, auth: { rows: [{ id: 'current', user }], updatedAt: Date.now() } });

  await context.taskCacheSession.get(user.id).preload({ kind: 'range', from: '2026-12-21', to: '2026-12-27' });

  expect(accounts).toEqual([user.id]);
  await context.taskCacheSession.clear();
  await context.auth.dispose();
});

it('서버가 그린 화면을 이어받다 앱 화면의 코드를 끝내 못 받으면, 던지지 않고 업무 데이터를 복원하지 않는다 (T354)', async () => {
  vi.mocked(importOrReload).mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'));
  const { hydrate, context } = getRouter().options;
  const user = { id: 'u1', email: 'a@b.co', name: '홍 길동' };
  const taskData = { userId: user.id, cursor: 1, tasks: [], projects: [], scopes: [] };
  await hydrate?.({ taskData, auth: { rows: [{ id: 'current', user }], updatedAt: Date.now() } });

  expect(context.auth.hasUser()).toBe(true);
  expect(context.taskCacheSession.userId).toBeUndefined();
  await context.auth.dispose();
});
