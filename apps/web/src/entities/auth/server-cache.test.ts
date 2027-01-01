import type { User } from '@tooday/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type AuthServerCache, type AuthTransport, createAuthServerCache } from '@/entities/auth/server-cache';
import { createSessionView } from '@/entities/auth/session-view';

const user: User = { id: 'u1', email: 'one@example.com', name: '하나' };
const resources: AuthServerCache[] = [];
function setup(overrides: Partial<AuthTransport> = {}) {
  const transport: AuthTransport = {
    getCurrentUser: vi.fn(async () => ({ user: null })),
    login: vi.fn(async () => user),
    signup: vi.fn(async () => user),
    logout: vi.fn(async () => {}),
    changePassword: vi.fn(async () => {}),
    logoutAll: vi.fn(async () => {}),
    deleteAccount: vi.fn(async () => {}),
    clearUserData: vi.fn(async () => {}),
    accountChanged: vi.fn(),
    signedOut: vi.fn(),
    ...overrides,
  };
  const data = createAuthServerCache(transport);
  data.provideView(createSessionView);
  resources.push(data);
  return { data, transport };
}
afterEach(async () => {
  await Promise.all(resources.splice(0).map((data) => data.dispose()));
});

describe('인증 DB와 업무 액션', () => {
  it('익명 → 로그인 → 로그아웃을 동일한 DB 뷰에 반영하고 사용자 데이터를 정리한다', async () => {
    const { data, transport } = setup();
    expect(await data.resolveUser()).toBeNull();
    const view = data.sessionView();
    const subscription = view.subscribeChanges(() => {});
    try {
      await data.commands.login({ email: user.email, password: 'password' });
      await vi.waitFor(() => expect([...view.values()][0]?.user).toEqual(user));
      expect(await data.resolveUser()).toEqual(user);
      await data.commands.logout();
      await vi.waitFor(() => expect([...view.values()][0]?.user).toBeNull());
      expect(await data.resolveUser()).toBeNull();
      expect(transport.clearUserData).toHaveBeenCalledTimes(2);
      expect(transport.getCurrentUser).toHaveBeenCalledTimes(1);
    } finally {
      subscription.unsubscribe();
    }
  });
  it('reloadUser는 캐시한 없음을 건너뛰고 서버에 다시 묻는다', async () => {
    const getCurrentUser = vi.fn<AuthTransport['getCurrentUser']>(async () => ({ user: null }));
    const { data } = setup({ getCurrentUser });
    expect(await data.resolveUser()).toBeNull();
    getCurrentUser.mockResolvedValue({ user });
    expect(await data.resolveUser()).toBeNull();
    expect(await data.reloadUser()).toEqual(user);
    expect(await data.resolveUser()).toEqual(user);
    expect(getCurrentUser).toHaveBeenCalledTimes(2);
  });
  it('로그아웃 실패는 로그인 사용자와 데이터를 지우지 않는다', async () => {
    const { data, transport } = setup({
      getCurrentUser: async () => ({ user }),
      logout: async () => {
        throw new Error('offline');
      },
    });
    await data.resolveUser();
    vi.mocked(transport.clearUserData).mockClear();
    await expect(data.commands.logout()).rejects.toThrow('offline');
    expect(await data.resolveUser()).toEqual(user);
    expect(transport.clearUserData).not.toHaveBeenCalled();
  });
  it('세션 종료 뒤 도착한 로그인 응답은 사용자를 복원하지 않는다', async () => {
    let resolve!: (user: User) => void;
    const { data } = setup({
      login: () =>
        new Promise((done) => {
          resolve = done;
        }),
    });
    await data.resolveUser();
    const pending = data.commands.login({ email: user.email, password: 'password' });
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await data.clear();
    resolve(user);
    await rejected;
    expect(await data.resolveUser()).toBeNull();
  });
  it('SSR 복원 후 같은 사용자 데이터를 추가 요청 없이 읽는다', async () => {
    const server = setup({ getCurrentUser: async () => ({ user }) });
    await server.data.resolveUser();
    const client = setup();
    client.data.hydrate(server.data.dehydrate());
    expect(await client.data.resolveUser()).toEqual(user);
    await client.data.sessionView().preload();
    expect([...client.data.sessionView().values()][0]?.user).toEqual(user);
    expect(client.transport.getCurrentUser).not.toHaveBeenCalled();
  });
  it('익명 결과를 재사용하지만 브라우저로 넘기지 않아, 브라우저가 한 번 스스로 확인한다 (T292)', async () => {
    const server = setup();
    expect(await server.data.resolveUser()).toBeNull();
    expect(await server.data.resolveUser()).toBeNull();
    expect(server.transport.getCurrentUser).toHaveBeenCalledTimes(1);
    const client = setup({ getCurrentUser: vi.fn(async () => ({ user })) });
    client.data.hydrate(server.data.dehydrate());
    expect(await client.data.resolveUser()).toEqual(user);
    expect(await client.data.resolveUser()).toEqual(user);
    expect(client.transport.getCurrentUser).toHaveBeenCalledTimes(1);
  });
  it('인증 환경을 버리면 연 뷰도 정리한다', async () => {
    const { data } = setup({ getCurrentUser: async () => ({ user }) });
    await data.resolveUser();
    const view = data.sessionView();
    await view.preload();
    await data.dispose();
    expect(view.status).toBe('cleaned-up');
  });
  it('네트워크 실패를 익명 사용자로 오인하지 않고 호출자에게 전달한다', async () => {
    const { data } = setup({
      getCurrentUser: async () => {
        throw new Error('offline');
      },
    });
    await expect(data.resolveUser()).rejects.toThrow('offline');
  });
});

describe('계정 보호 명령 (T051 D)', () => {
  it('비밀번호 변경은 세션과 사용자 데이터를 유지한다', async () => {
    const { data, transport } = setup({ getCurrentUser: async () => ({ user }) });
    await data.resolveUser();
    vi.mocked(transport.clearUserData).mockClear();
    await data.commands.changePassword({ currentPassword: 'old-password', newPassword: 'new-password' });
    expect(transport.changePassword).toHaveBeenCalledWith(
      user.id,
      { currentPassword: 'old-password', newPassword: 'new-password' },
      expect.any(AbortSignal),
    );
    expect(await data.resolveUser()).toEqual(user);
    expect(transport.clearUserData).not.toHaveBeenCalled();
  });
  it('모든 기기 로그아웃·계정 삭제는 성공 시 세션과 사용자 데이터를 비운다', async () => {
    for (const run of [
      (data: AuthServerCache) => data.commands.logoutAll(),
      (data: AuthServerCache) => data.commands.deleteAccount({ password: 'password' }),
    ]) {
      const { data, transport } = setup({ getCurrentUser: async () => ({ user }) });
      await data.resolveUser();
      vi.mocked(transport.clearUserData).mockClear();
      await run(data);
      expect(await data.resolveUser()).toBeNull();
      expect(transport.clearUserData).toHaveBeenCalled();
    }
  });
  it('계정 삭제가 실패하면(비밀번호 오류) 세션을 지우지 않는다', async () => {
    const { data, transport } = setup({
      getCurrentUser: async () => ({ user }),
      deleteAccount: async () => {
        throw new Error('forbidden');
      },
    });
    await data.resolveUser();
    vi.mocked(transport.clearUserData).mockClear();
    await expect(data.commands.deleteAccount({ password: 'wrong' })).rejects.toThrow('forbidden');
    expect(await data.resolveUser()).toEqual(user);
    expect(transport.clearUserData).not.toHaveBeenCalled();
  });
});

describe.each([
  { name: 'logout', run: (data: AuthServerCache) => data.commands.logout() },
  { name: 'logoutAll', run: (data: AuthServerCache) => data.commands.logoutAll() },
  { name: 'deleteAccount', run: (data: AuthServerCache) => data.commands.deleteAccount({ password: 'password' }) },
] as const)('나가기: $name (T321)', ({ name, run }) => {
  const other: User = { id: 'u2', email: 'two@example.com', name: '둘' };

  it('성공하면 사용자 데이터를 모두 비운 다음 나갔다고 한 번 알린다', async () => {
    const events: string[] = [];
    const { data } = setup({
      getCurrentUser: async () => ({ user }),
      [name]: async () => void events.push('답'),
      clearUserData: async () => {
        await Promise.resolve();
        events.push('비움');
      },
      signedOut: () => events.push(`알림(${data.hasUser() ? '사용자 있음' : '사용자 없음'})`),
    });
    await data.resolveUser();
    events.length = 0;
    await run(data);
    expect(events).toEqual(['답', '비움', '알림(사용자 없음)']);
  });

  it('실패하면 알리지 않는다', async () => {
    const { data, transport } = setup({
      getCurrentUser: async () => ({ user }),
      [name]: async () => {
        throw new Error('offline');
      },
    });
    await data.resolveUser();
    await expect(run(data)).rejects.toThrow('offline');
    expect(transport.signedOut).not.toHaveBeenCalled();
    expect(await data.resolveUser()).toEqual(user);
  });

  it('세션이 먼저 끝나고 새로 로그인한 뒤에 온 답은 새 세션을 건드리지 않고, 요청도 끊는다', async () => {
    const answer = Promise.withResolvers<void>();
    const send = vi.fn((..._sent: unknown[]) => answer.promise);
    const { data, transport } = setup({
      getCurrentUser: async () => ({ user }),
      login: async () => other,
      [name]: send,
    });
    await data.resolveUser();
    const late = expect(run(data)).rejects.toMatchObject({ name: 'AbortError' });
    await data.clear();
    expect(send.mock.lastCall?.at(-1)).toMatchObject({ aborted: true });
    await data.commands.login({ email: other.email, password: 'password' });
    vi.mocked(transport.clearUserData).mockClear();
    answer.resolve();
    await late;
    expect(await data.resolveUser()).toEqual(other);
    expect(transport.clearUserData).not.toHaveBeenCalled();
    expect(transport.signedOut).not.toHaveBeenCalled();
  });
});

describe('이 탭이 아는 계정 (T297)', () => {
  const other: User = { id: 'u2', email: 'two@example.com', name: '둘' };
  const credentials = { email: user.email, password: 'password' };
  const statedAccount = async ({ data, transport }: ReturnType<typeof setup>) => {
    await data.commands.logoutAll();
    return vi.mocked(transport.logoutAll).mock.calls.at(-1)?.[0];
  };

  it.each<{ how: string; know: (context: ReturnType<typeof setup>) => unknown }>([
    { how: '서버에 물어서', know: ({ data }) => data.resolveUser() },
    { how: '로그인해서', know: ({ data }) => data.commands.login(credentials) },
    { how: '서버 렌더에서', know: ({ data }) => data.hydrate({ rows: [{ id: 'current', user }], updatedAt: Date.now() }) },
  ])('$how 알게 된 계정을 밝히고, 알고 있다고 답한다', async ({ know }) => {
    const context = setup({ getCurrentUser: async () => ({ user }) });
    expect(context.data.hasUser()).toBe(false);
    await know(context);
    expect(context.data.hasUser()).toBe(true);
    expect(await statedAccount(context)).toBe(user.id);
  });

  it('비밀번호 변경, 계정 삭제, 모든 기기에서 로그아웃이 모두 아는 계정을 밝힌다', async () => {
    const { data, transport } = setup();
    await data.commands.login(credentials);
    await data.commands.changePassword({ currentPassword: 'old-password', newPassword: 'new-password' });
    await data.commands.deleteAccount({ password: 'new-password' });
    await data.commands.login(credentials);
    await data.commands.logoutAll();
    for (const command of [transport.changePassword, transport.deleteAccount, transport.logoutAll]) {
      expect(vi.mocked(command).mock.calls.map(([stated]) => stated)).toEqual([user.id]);
    }
  });

  it.each<{ how: string; forget: (context: ReturnType<typeof setup>) => unknown }>([
    { how: '세션을 비우면', forget: ({ data }) => data.clear() },
    { how: '로그아웃하면', forget: ({ data }) => data.commands.logout() },
  ])('$how 앞 계정을 밝히지 않는다', async ({ forget }) => {
    const context = setup();
    await context.data.commands.login(credentials);
    await forget(context);
    expect(context.data.hasUser()).toBe(false);
    expect(await statedAccount(context)).toBe('');
  });

  it.each([
    { answer: other, told: 1 },
    { answer: user, told: 0 },
    { answer: null, told: 0 },
  ])('다시 물은 답이 다른 계정일 때만 계정이 바뀌었다고 알린다: $answer.id', async ({ answer, told }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const { data, transport } = setup({ getCurrentUser: vi.fn(async () => ({ user: answer })) });
      await data.commands.login(credentials);
      await data.sessionView().preload();
      vi.setSystemTime(Date.now() + 16 * 60_000);
      await data.resolveUser();
      await vi.waitFor(() => expect(transport.getCurrentUser).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect([...data.sessionView().values()][0]?.user).toEqual(answer));
      expect(transport.accountChanged).toHaveBeenCalledTimes(told);
    } finally {
      vi.useRealTimers();
    }
  });
});
