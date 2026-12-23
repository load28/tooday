import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTrpc, RefreshUnavailableError, refreshSession, type TrpcContext } from '@/app/trpc';

vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));

function tabLocks() {
  const waiting: Array<() => void> = [];
  let holder: ((stolen: DOMException) => void) | undefined;
  return {
    request<T>(_name: string, options: LockOptions, work: () => Promise<T>): Promise<T> {
      return new Promise((resolve, reject) => {
        const hold = () => {
          holder = reject;
          work()
            .then(resolve, reject)
            .finally(() => {
              if (holder !== reject) return;
              holder = undefined;
              waiting.shift()?.();
            });
        };
        if (holder && !options.steal) return void waiting.push(hold);
        holder?.(new DOMException('The lock was stolen', 'AbortError'));
        hold();
      });
    },
  };
}

const ACCEPTED = { result: { data: { ok: true } } };
const REJECTED = { error: { message: '거절', code: -32_001, data: { code: 'UNAUTHORIZED', httpStatus: 401 } } };

interface Sent {
  procedure: string;
  signal: AbortSignal;
  answer(status: number): void;
  fail(): void;
}

function holdAnswers() {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', (input: string, { signal }: { signal: AbortSignal }) => {
    const answered = Promise.withResolvers<Response>();
    signal.addEventListener('abort', () => answered.reject(signal.reason));
    sent.push({
      procedure: new URL(input).pathname.replace('/trpc/', ''),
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
  'auth.login': () => createTrpc().sessionRpc.login.mutate(account),
  'auth.signup': () => createTrpc().sessionRpc.signup.mutate({ ...account, name: '하나' }),
  'auth.changePassword': () =>
    createTrpc().rpcFor('u1').auth.changePassword.mutate({ currentPassword: 'password-1', newPassword: 'password-2' }),
};
const REMOVING = {
  'auth.logout': () => createTrpc().sessionRpc.logout.mutate({}),
  'auth.logoutAll': () => createTrpc().rpcFor('u1').auth.logoutAll.mutate(),
  'auth.deleteAccount': () => createTrpc().rpcFor('u1').auth.deleteAccount.mutate({ password: 'password-1' }),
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
  vi.stubGlobal('navigator', { locks: tabLocks() });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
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
  ])('로그인이 %s 끊긴 갱신을 다시 보낸다', async (_name, end) => {
    const bff = holdAnswers();
    const refreshed = refreshSession();
    await bff.arrived('auth.refresh');
    const loggedIn = settled(RENEWING['auth.login']());
    end(await bff.arrived('auth.refresh', 'auth.login'));
    await expect(loggedIn).resolves.toBe('failed');
    (await bff.arrived('auth.refresh', 'auth.login', 'auth.refresh')).answer(200);
    await expect(refreshed).resolves.toBe(true);
  });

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
    const loggedIn = settled(createTrpc().sessionRpc.login.mutate(account, { signal: caller.signal }));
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
    const done = settled(read(createTrpc()));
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
    const trpc = createTrpc();
    const lost = vi.fn();
    trpc.onSessionLost(lost);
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
