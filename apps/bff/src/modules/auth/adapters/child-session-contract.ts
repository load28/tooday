import { describe, expect, it, setSystemTime } from 'bun:test';
import type { RefreshToken, RefreshTokenStore } from '#bff/modules/auth/ports';

const TTL = { idleTtlMs: 60_000, absoluteTtlMs: 120_000, reuseGraceMs: 0 };

interface ChildSessionContractOptions {
  makeStore(options: {
    idleTtlMs: number;
    absoluteTtlMs: number;
    reuseGraceMs: number;
  }): Promise<{ store: RefreshTokenStore; userId: string }>;
}

async function present(pending: Promise<RefreshToken | null>): Promise<RefreshToken> {
  const token = await pending;
  if (!token) throw new Error('토큰을 받지 못했다');
  return token;
}

function unrecordedTokenOf({ token }: RefreshToken): string {
  return `${token.split('.')[0]}.${'0'.repeat(64)}`;
}

export function describeChildSessionContract({ makeStore }: ChildSessionContractOptions): void {
  describe('앱 세션에 딸린 웹 세션 (T416)', () => {
    async function setup(ttl: Partial<typeof TTL> = {}) {
      const { store, userId } = await makeStore({ ...TTL, ...ttl });
      const app = await store.issue(userId);
      const web = await present(store.issueChild(app.sessionId));
      const other = await store.issue(userId);
      const otherWeb = await present(store.issueChild(other.sessionId));
      const reused: unknown[] = [];
      const rotate = (token: string) => store.rotate(token, { onReuseDetected: (session) => reused.push(session) });
      const live = async () => ({
        app: await store.isSessionLive(app.sessionId),
        web: await store.isSessionLive(web.sessionId),
        other: await store.isSessionLive(other.sessionId),
        otherWeb: await store.isSessionLive(otherWeb.sessionId),
      });
      return { store, userId, app, web, reused, rotate, live };
    }

    const ALL_LIVE = { app: true, web: true, other: true, otherWeb: true };
    const BOTH_ENDED = { ...ALL_LIVE, app: false, web: false };
    const WEB_ENDED = { ...ALL_LIVE, web: false };

    it('웹 세션은 앱 세션의 사용자, 절대 만료, 시작 시각을 물려받고, 회전해도 앱 세션에 딸려 있다', async () => {
      const { app, web, rotate, live } = await setup();
      const inherited = {
        userId: app.userId,
        parentSessionId: app.sessionId,
        absoluteExpiresAt: app.absoluteExpiresAt,
        sessionCreatedAt: app.sessionCreatedAt,
      };
      expect(app.parentSessionId).toBeNull();
      expect(web).toMatchObject(inherited);
      expect(web.sessionId).not.toBe(app.sessionId);
      const second = await present(rotate(web.token));
      const third = await present(rotate(second.token));
      for (const token of [second, third]) expect(token).toMatchObject({ ...inherited, sessionId: web.sessionId });
      expect((await present(rotate(app.token))).parentSessionId).toBeNull();
      expect(await live()).toEqual(ALL_LIVE);
    });

    it('웹 세션의 idle은 만든 때부터 세고, 앱 세션의 절대 만료에서 잘린다', async () => {
      const { store, userId } = await makeStore(TTL);
      const app = await store.issue(userId);
      try {
        setSystemTime(new Date(app.sessionCreatedAt + 30_000));
        expect((await present(store.issueChild(app.sessionId))).expiresAt).toBe(app.sessionCreatedAt + 90_000);
        const renewed = await present(store.rotate(app.token));
        setSystemTime(new Date(app.sessionCreatedAt + 80_000));
        const late = await present(store.issueChild(renewed.sessionId));
        expect(late.expiresAt).toBe(app.absoluteExpiresAt);
        expect(late.absoluteExpiresAt).toBe(app.absoluteExpiresAt);
      } finally {
        setSystemTime();
      }
    });

    it.each(['app', 'web'] as const)('어느 쪽 토큰으로 로그아웃해도 둘 다 끝나고 다른 세션은 남는다: %s', async (side) => {
      const { store, app, web, reused, rotate, live } = await setup();
      await store.revoke({ app, web }[side].token);
      expect(await live()).toEqual(BOTH_ENDED);
      expect(await rotate(app.token)).toBeNull();
      expect(await rotate(web.token)).toBeNull();
      expect(reused).toEqual([]);
    });

    it.each(['app', 'web'] as const)('두 번 회전한 뒤에도 어느 쪽 토큰으로든 로그아웃하면 둘 다 끝난다: %s', async (side) => {
      const { store, app, web, rotate, live } = await setup();
      const latest = {
        app: await present(rotate((await present(rotate(app.token))).token)),
        web: await present(rotate((await present(rotate(web.token))).token)),
      };
      await store.revoke(latest[side].token);
      expect(await live()).toEqual(BOTH_ENDED);
      expect(await rotate(latest.app.token)).toBeNull();
      expect(await rotate(latest.web.token)).toBeNull();
    });

    it('저장소에 기록이 없는 웹 세션의 토큰으로 로그아웃해도 둘 다 끝난다', async () => {
      const { store, web, live } = await setup();
      await store.revoke(unrecordedTokenOf(web));
      expect(await live()).toEqual(BOTH_ENDED);
    });

    it('앱 세션의 재사용이 드러나면 둘 다 끝난다', async () => {
      const { userId, app, web, reused, rotate, live } = await setup();
      await present(rotate(app.token));
      expect(await rotate(app.token)).toBeNull();
      expect(reused).toEqual([{ userId, sessionId: app.sessionId }]);
      expect(await live()).toEqual(BOTH_ENDED);
      expect(await rotate(web.token)).toBeNull();
      expect(reused).toHaveLength(1);
    });

    it.each([
      ['회전된 토큰', (web: RefreshToken) => web.token],
      ['저장소에 기록이 없는 토큰', unrecordedTokenOf],
    ])('웹 세션의 재사용이 드러나면 웹 세션만 끝나고, 앱 세션은 새 웹 세션을 만든다: %s', async (_name, reusedToken) => {
      const { store, userId, app, web, reused, rotate, live } = await setup();
      const next = await present(rotate(web.token));
      expect(await rotate(reusedToken(web))).toBeNull();
      expect(reused).toEqual([{ userId, sessionId: web.sessionId }]);
      expect(await live()).toEqual(WEB_ENDED);
      expect(await rotate(next.token)).toBeNull();
      const again = await present(store.issueChild(app.sessionId));
      expect(await rotate(again.token)).toMatchObject({ parentSessionId: app.sessionId });
    });

    it('웹 세션을 새로 만들면 앞의 웹 세션만 끝난다', async () => {
      const { store, app, web, reused, rotate, live } = await setup();
      const replaced = await present(rotate(web.token));
      const fresh = await present(store.issueChild(app.sessionId));
      expect(fresh.sessionId).not.toBe(web.sessionId);
      expect(await live()).toEqual(WEB_ENDED);
      expect(await rotate(replaced.token)).toBeNull();
      expect(await store.isSessionLive(fresh.sessionId)).toBe(true);
      expect(await rotate(app.token)).not.toBeNull();
      expect(reused).toEqual([]);
    });

    it('웹 세션을 동시에 여럿 만들어도 살아 있는 것은 하나다', async () => {
      const { store, app, live } = await setup();
      const made = await Promise.all([1, 2, 3].map(() => present(store.issueChild(app.sessionId))));
      const alive = await Promise.all(made.map(({ sessionId }) => store.isSessionLive(sessionId)));
      expect(alive.filter(Boolean)).toHaveLength(1);
      expect(await live()).toEqual(WEB_ENDED);
    });

    it('끝난 앱 세션, 모르는 세션, 웹 세션으로는 웹 세션을 만들 수 없다', async () => {
      const { store, app, web, live } = await setup();
      expect(await store.issueChild(web.sessionId)).toBeNull();
      expect(await store.issueChild(crypto.randomUUID())).toBeNull();
      expect(await live()).toEqual(ALL_LIVE);
      await store.revoke(app.token);
      expect(await store.issueChild(app.sessionId)).toBeNull();
      expect(await live()).toEqual(BOTH_ENDED);
    });

    it('그 사용자의 전체 폐기는 웹 세션도 끝낸다', async () => {
      const { store, userId, live } = await setup();
      await store.revokeAllForUser(userId);
      expect(await live()).toEqual({ app: false, web: false, other: false, otherWeb: false });
    });

    describe('앱 세션이 쓰이지 않아 만료된 뒤', () => {
      async function setupExpired() {
        const context = await setup({ idleTtlMs: 2_000 });
        await Bun.sleep(1_000);
        const web = await present(context.rotate(context.web.token));
        await Bun.sleep(context.app.expiresAt - Date.now() + 30);
        await context.store.deleteExpired(10);
        expect(await context.store.isSessionLive(context.app.sessionId)).toBe(false);
        expect(await context.store.isSessionLive(web.sessionId)).toBe(true);
        return { ...context, previous: context.web, web };
      }

      it.each([
        ['지금의 토큰', ({ web }: { web: RefreshToken; previous: RefreshToken }) => web.token],
        ['회전된 토큰', ({ previous }: { web: RefreshToken; previous: RefreshToken }) => previous.token],
        ['저장소에 기록이 없는 토큰', ({ web }: { web: RefreshToken; previous: RefreshToken }) => unrecordedTokenOf(web)],
      ])('웹 세션의 회전은 거절되고 웹 세션도 끝난다. 재사용으로 알리지 않는다: %s', async (_name, pick) => {
        const context = await setupExpired();
        expect(await context.rotate(pick(context))).toBeNull();
        expect(context.reused).toEqual([]);
        expect(await context.store.isSessionLive(context.web.sessionId)).toBe(false);
      });

      it('웹 세션으로 로그아웃하면 웹 세션이 끝난다', async () => {
        const { store, web } = await setupExpired();
        await store.revoke(web.token);
        expect(await store.isSessionLive(web.sessionId)).toBe(false);
      });

      it('새 웹 세션을 만들 수 없다', async () => {
        const { store, app } = await setupExpired();
        expect(await store.issueChild(app.sessionId)).toBeNull();
      });
    });
  });
}
