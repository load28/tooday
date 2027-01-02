import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RefreshUnavailableError, refreshSession } from '@/app/refresh-session';
import { announceCookiesChanged, onCookiesChanged } from '@/app/session-cookies';
import type { TrpcContext } from '@/app/trpc';
import { createTestTrpc } from '@/app/trpc.fixture';

vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));

const ACCEPTED = { result: { data: { ok: true } } };
const REJECTED = { error: { message: '거절', code: -32_001, data: { code: 'UNAUTHORIZED', httpStatus: 401 } } };

interface Sent {
  procedure: string;
  body: unknown;
  signal: AbortSignal;
  answer(status: number): void;
  fail(): void;
}

function holdAnswers() {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', (input: string, { body, signal }: { body?: unknown; signal: AbortSignal }) => {
    if (signal.aborted) return Promise.reject(signal.reason);
    const answered = Promise.withResolvers<Response>();
    signal.addEventListener('abort', () => answered.reject(signal.reason));
    sent.push({
      procedure: new URL(input).pathname.replace('/trpc/', ''),
      body,
      signal,
      answer: (status) => answered.resolve(Response.json(status < 400 ? ACCEPTED : REJECTED, { status })),
      fail: () => answered.reject(new TypeError('Failed to fetch')),
    });
    return answered.promise;
  });
  return {
    sent,
    async arrived(...procedures: string[]) {
      await vi.waitFor(() => expect(sent).toHaveLength(procedures.length));
      expect(sent.map(({ procedure }) => procedure)).toEqual(procedures);
      const last = sent.at(-1);
      if (!last) throw new Error('보낸 요청이 없다');
      return last;
    },
  };
}

const account = { email: 'a@tooday.app', password: 'password-1' };
const RENEWING = {
  'auth.login': () => createTestTrpc().sessionRpc.login.mutate(account),
  'auth.signup': () => createTestTrpc().sessionRpc.signup.mutate({ ...account, name: '하나' }),
  'auth.changePassword': () =>
    createTestTrpc().rpcFor('u1').auth.changePassword.mutate({ currentPassword: 'password-1', newPassword: 'password-2' }),
};
const REMOVING = {
  'auth.logout': () => createTestTrpc().sessionRpc.logout.mutate({}),
  'auth.logoutAll': () => createTestTrpc().rpcFor('u1').auth.logoutAll.mutate(),
  'auth.deleteAccount': () => createTestTrpc().rpcFor('u1').auth.deleteAccount.mutate({ password: 'password-1' }),
};
const READING = {
  'auth.getCurrentUser': (trpc: TrpcContext) => trpc.sessionRpc.getCurrentUser.query(),
  'task.projects': (trpc: TrpcContext) => trpc.rpcFor('u1').task.projects.query(),
};

const settled = (work: Promise<unknown>) =>
  work.then(
    () => 'ok',
    () => 'failed',
  );

beforeEach(() => {
  const items = new Map<string, string>();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    },
  });
  let now = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => ++now);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('쿠키를 바꾸는 요청은 탭 사이에 하나씩 보낸다 (T309)', () => {
  it.each(Object.entries(RENEWING))('%s이(가) 갱신을 끊고 바로 나가며, 끊긴 갱신은 다시 보내지 않는다', async (name, act) => {
    const bff = holdAnswers();
    const refreshed = refreshSession();
    const refresh = await bff.arrived('auth.refresh');
    const acted = settled(act());
    const action = await bff.arrived('auth.refresh', name);
    expect(refresh.signal.aborted).toBe(true);
    action.answer(200);
    await expect(acted).resolves.toBe('ok');
    await expect(refreshed).resolves.toBe(true);
    await bff.arrived('auth.refresh', name);
  });

  it.each(Object.entries(REMOVING))('%s이(가) 갱신을 끊고 바로 나가며, 끊긴 갱신은 다시 물어 401을 받는다', async (name, act) => {
    const bff = holdAnswers();
    const refreshed = refreshSession();
    const refresh = await bff.arrived('auth.refresh');
    const acted = settled(act());
    const action = await bff.arrived('auth.refresh', name);
    expect(refresh.signal.aborted).toBe(true);
    action.answer(200);
    await expect(acted).resolves.toBe('ok');
    (await bff.arrived('auth.refresh', name, 'auth.refresh')).answer(401);
    await expect(refreshed).resolves.toBe(false);
  });

  it.each([
    ['거절되면', (login: Sent) => login.answer(401)],
    ['답을 받지 못하면', (login: Sent) => login.fail()],
  ])('로그인이 %s 끊긴 갱신을 같은 갱신 키로 다시 보낸다', async (_name, end) => {
    const bff = holdAnswers();
    const refreshed = refreshSession();
    const refresh = await bff.arrived('auth.refresh');
    const loggedIn = settled(RENEWING['auth.login']());
    end(await bff.arrived('auth.refresh', 'auth.login'));
    await expect(loggedIn).resolves.toBe('failed');
    const again = await bff.arrived('auth.refresh', 'auth.login', 'auth.refresh');
    expect(again.body).toBe(refresh.body);
    again.answer(200);
    await expect(refreshed).resolves.toBe(true);
  });

  it.each([
    { storage: '있으면', stub: () => {}, afterLogin: [] },
    { storage: '없으면', stub: () => vi.stubGlobal('window', {}), afterLogin: ['auth.refresh'] },
  ])(
    '다른 갱신과 겹쳐(409) 기다리는 사이 로그인하면, 기다리던 갱신은 더 나가지 않는다: localStorage가 $storage (T327)',
    async ({ stub, afterLogin }) => {
      stub();
      vi.spyOn(Math, 'random').mockReturnValue(0.5);
      const bff = holdAnswers();
      const refreshed = refreshSession();
      (await bff.arrived('auth.refresh')).answer(409);
      await new Promise((resolve) => setTimeout(resolve, 20));
      const loggedIn = settled(RENEWING['auth.login']());
      (await bff.arrived('auth.refresh', 'auth.login')).answer(200);
      await expect(loggedIn).resolves.toBe('ok');
      const sent = ['auth.refresh', 'auth.login', ...afterLogin];
      (await bff.arrived(...sent)).answer(200);
      await expect(refreshed).resolves.toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 150));
      await bff.arrived(...sent);
    },
  );

  it.each(['auth.login', 'auth.signup'] as const)('%s의 401은 갱신하지 않고 그대로 알린다', async (name) => {
    const bff = holdAnswers();
    const acted = settled(RENEWING[name]());
    (await bff.arrived(name)).answer(401);
    await expect(acted).resolves.toBe('failed');
    await bff.arrived(name);
  });

  it('갱신은 빼앗길 때마다 다시 줄을 서고, 답을 받으면 끝난다', async () => {
    const bff = holdAnswers();
    const refreshed = refreshSession();
    await bff.arrived('auth.refresh');
    const first = settled(RENEWING['auth.login']());
    (await bff.arrived('auth.refresh', 'auth.login')).answer(401);
    await expect(first).resolves.toBe('failed');
    const again = await bff.arrived('auth.refresh', 'auth.login', 'auth.refresh');
    const second = settled(RENEWING['auth.login']());
    (await bff.arrived('auth.refresh', 'auth.login', 'auth.refresh', 'auth.login')).answer(401);
    expect(again.signal.aborted).toBe(true);
    await expect(second).resolves.toBe('failed');
    (await bff.arrived('auth.refresh', 'auth.login', 'auth.refresh', 'auth.login', 'auth.refresh')).answer(200);
    await expect(refreshed).resolves.toBe(true);
  });

  it('부른 쪽이 로그인을 취소하면 기다리던 갱신이 나간다', async () => {
    const bff = holdAnswers();
    const caller = new AbortController();
    const loggedIn = settled(createTestTrpc().sessionRpc.login.mutate(account, { signal: caller.signal }));
    const login = await bff.arrived('auth.login');
    const refreshed = refreshSession();
    caller.abort();
    await expect(loggedIn).resolves.toBe('failed');
    expect(login.signal.aborted).toBe(true);
    (await bff.arrived('auth.login', 'auth.refresh')).answer(200);
    await expect(refreshed).resolves.toBe(true);
  });

  it('갱신은 진행 중인 로그인을 끊지 않고 기다린다', async () => {
    const bff = holdAnswers();
    const loggedIn = settled(RENEWING['auth.login']());
    const login = await bff.arrived('auth.login');
    const refreshed = refreshSession();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await bff.arrived('auth.login');
    expect(login.signal.aborted).toBe(false);
    login.answer(200);
    await expect(loggedIn).resolves.toBe('ok');
    await expect(refreshed).resolves.toBe(true);
    await bff.arrived('auth.login');
  });

  it('쿠키를 바꾸는 둘이 겹치면 늦게 누른 것이 남는다', async () => {
    const bff = holdAnswers();
    const loggedIn = settled(RENEWING['auth.login']());
    const login = await bff.arrived('auth.login');
    const loggedOut = settled(REMOVING['auth.logout']());
    const logout = await bff.arrived('auth.login', 'auth.logout');
    expect(login.signal.aborted).toBe(true);
    await expect(loggedIn).resolves.toBe('failed');
    logout.answer(200);
    await expect(loggedOut).resolves.toBe('ok');
  });

  it.each(Object.entries(READING))('%s은(는) 갱신을 기다리지도 끊지도 않는다', async (name, read) => {
    const bff = holdAnswers();
    const refreshed = refreshSession();
    const refresh = await bff.arrived('auth.refresh');
    const done = settled(read(createTestTrpc()));
    (await bff.arrived('auth.refresh', name)).answer(200);
    await expect(done).resolves.toBe('ok');
    expect(refresh.signal.aborted).toBe(false);
    refresh.answer(200);
    await expect(refreshed).resolves.toBe(true);
  });

  it.each([
    { name: 'auth.getCurrentUser' as const, checkingUser: true },
    { name: 'task.projects' as const, checkingUser: false },
  ])('갱신이 거절되면 $name이 사용자 확인이었는지($checkingUser) 알린다', async ({ name, checkingUser }) => {
    const bff = holdAnswers();
    const lost = vi.fn();
    const trpc = createTestTrpc({ onSessionLost: lost });
    const read = settled(READING[name](trpc));
    (await bff.arrived(name)).answer(401);
    (await bff.arrived(name, 'auth.refresh')).answer(401);
    await expect(read).resolves.toBe('failed');
    expect(lost.mock.calls).toEqual([[{ checkingUser }]]);
  });

  it('비밀번호 변경이 401이면 갱신한 뒤 다시 보내고, 그동안에도 다른 갱신은 기다린다', async () => {
    const bff = holdAnswers();
    const changed = settled(RENEWING['auth.changePassword']());
    (await bff.arrived('auth.changePassword')).answer(401);
    (await bff.arrived('auth.changePassword', 'auth.refresh')).answer(200);
    const again = await bff.arrived('auth.changePassword', 'auth.refresh', 'auth.changePassword');
    const refreshed = refreshSession();
    await new Promise((resolve) => setTimeout(resolve, 20));
    again.answer(200);
    await expect(changed).resolves.toBe('ok');
    await expect(refreshed).resolves.toBe(true);
    await bff.arrived('auth.changePassword', 'auth.refresh', 'auth.changePassword');
  });

  it('갱신이 스스로 실패하면 다시 보내지 않는다', async () => {
    const bff = holdAnswers();
    const refreshed = refreshSession().catch((error: unknown) => error);
    (await bff.arrived('auth.refresh')).fail();
    expect(await refreshed).toBeInstanceOf(RefreshUnavailableError);
    await bff.arrived('auth.refresh');
  });

  it.each(['https://auth.tooday.test', 'https://api.tooday.test/auth.v1'])(
    'BFF 주소(%s)에 auth.이 들어 있어도 쿠키를 바꾸는 요청을 알아본다',
    async (bffUrl) => {
      vi.stubEnv('BFF_INTERNAL_URL', bffUrl);
      const bff = holdAnswers();
      const refreshed = refreshSession();
      const refresh = await vi.waitFor(() => bff.sent[0] ?? Promise.reject(new Error('갱신이 나가지 않았다')));
      const loggedIn = settled(RENEWING['auth.login']());
      const login = await vi.waitFor(() => bff.sent[1] ?? Promise.reject(new Error('로그인이 나가지 않았다')));
      expect(refresh.signal.aborted).toBe(true);
      login.answer(200);
      await expect(loggedIn).resolves.toBe('ok');
      await expect(refreshed).resolves.toBe(true);
      expect(bff.sent).toHaveLength(2);
    },
  );

  it('배포 전에 열린 화면이 쥔 잠금도 빼앗는다', async () => {
    const held = settled(navigator.locks.request('tooday:refresh', () => new Promise(() => {})));
    const bff = holdAnswers();
    const loggedIn = settled(RENEWING['auth.login']());
    (await bff.arrived('auth.login')).answer(200);
    await expect(loggedIn).resolves.toBe('ok');
    await expect(held).resolves.toBe('failed');
  });

  describe('일이 끝난 뒤, 잠금이 풀리기 전에 빼앗기면', () => {
    beforeEach(() => {
      const takenAfterWork = async (_name: string, _options: LockOptions, work: () => Promise<unknown>) => {
        await Promise.allSettled([work()]);
        throw new DOMException('The lock was stolen', 'AbortError');
      };
      vi.stubGlobal('navigator', { locks: { request: takenAfterWork } });
    });

    it.each([
      [200, true],
      [401, false],
    ])('갱신은 받은 답(%i)을 그대로 따른다', async (status, renewed) => {
      const bff = holdAnswers();
      const refreshed = refreshSession();
      (await bff.arrived('auth.refresh')).answer(status);
      await expect(refreshed).resolves.toBe(renewed);
      await bff.arrived('auth.refresh');
    });

    it('갱신이 답을 받지 못했으면 그렇게 알린다', async () => {
      const bff = holdAnswers();
      const refreshed = refreshSession().catch((error: unknown) => error);
      (await bff.arrived('auth.refresh')).fail();
      expect(await refreshed).toBeInstanceOf(RefreshUnavailableError);
      await bff.arrived('auth.refresh');
    });

    it.each([
      [200, 'ok'],
      [401, 'failed'],
    ])('로그인은 받은 답(%i)을 그대로 따르고, 그 본문을 끊지 않는다', async (status, end) => {
      const bff = holdAnswers();
      const loggedIn = settled(RENEWING['auth.login']());
      const login = await bff.arrived('auth.login');
      login.answer(status);
      await expect(loggedIn).resolves.toBe(end);
      expect(login.signal.aborted).toBe(false);
      await bff.arrived('auth.login');
    });
  });

  const denied = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    throw new DOMException('denied', 'SecurityError');
  };
  it.each([
    ['Web Locks가 없으면', {}],
    ['Web Locks가 거절하면', { locks: { request: denied } }],
  ])('%s 서로 끊지 않고 그대로 한 번씩 보낸다', async (_name, navigator) => {
    vi.stubGlobal('navigator', navigator);
    const bff = holdAnswers();
    const refreshed = refreshSession();
    const refresh = await bff.arrived('auth.refresh');
    const loggedIn = settled(RENEWING['auth.login']());
    (await bff.arrived('auth.refresh', 'auth.login')).answer(200);
    await expect(loggedIn).resolves.toBe('ok');
    expect(refresh.signal.aborted).toBe(false);
    refresh.answer(200);
    await expect(refreshed).resolves.toBe(true);
    await bff.arrived('auth.refresh', 'auth.login');
  });

  it('Web Locks가 거절해도 갱신의 실패는 다시 보내지 않고 알린다', async () => {
    vi.stubGlobal('navigator', { locks: { request: denied } });
    const bff = holdAnswers();
    const refreshed = refreshSession().catch((error: unknown) => error);
    (await bff.arrived('auth.refresh')).fail();
    expect(await refreshed).toBeInstanceOf(RefreshUnavailableError);
    await bff.arrived('auth.refresh');
  });
});

describe('쿠키가 바뀌면 알린다 (T457)', () => {
  function listen() {
    const heard = vi.fn();
    const stop = onCookiesChanged(heard);
    return { heard, stop };
  }

  it.each(Object.entries(RENEWING))('%s가 성공하면 알린다', async (_procedure, send) => {
    const { heard, stop } = listen();
    const answers = holdAnswers();
    const sending = settled(send());
    (await answers.arrived(_procedure)).answer(200);
    expect(await sending).toBe('ok');
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
  });

  it.each(Object.entries(REMOVING))('%s가 성공하면 알린다', async (_procedure, send) => {
    const { heard, stop } = listen();
    const answers = holdAnswers();
    const sending = settled(send());
    (await answers.arrived(_procedure)).answer(200);
    expect(await sending).toBe('ok');
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
  });

  it('실패한 로그아웃은 알리지 않는다', async () => {
    const { heard, stop } = listen();
    const answers = holdAnswers();
    const sending = settled(REMOVING['auth.logout']());
    (await answers.arrived('auth.logout')).answer(500);
    expect(await sending).toBe('failed');
    expect(heard).not.toHaveBeenCalled();
    stop();
  });

  it('갱신이 성공하면 알린다', async () => {
    const { heard, stop } = listen();
    const answers = holdAnswers();
    const refreshing = refreshSession();
    (await answers.arrived('auth.refresh')).answer(200);
    expect(await refreshing).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
  });

  it('듣기를 그만두면 알리지 않고, 한 듣는 쪽의 오류가 다른 쪽을 막지 않는다', () => {
    const stopped = listen();
    stopped.stop();
    const broken = onCookiesChanged(() => {
      throw new Error('boom');
    });
    const { heard, stop } = listen();
    announceCookiesChanged();
    expect(stopped.heard).not.toHaveBeenCalled();
    expect(heard).toHaveBeenCalledTimes(1);
    broken();
    stop();
  });
});
