import type { User } from '@tooday/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type AuthServerCache, type AuthTransport, createAuthServerCache } from '@/entities/auth/server-cache';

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
    ...overrides,
  };
  const data = createAuthServerCache(transport);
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
