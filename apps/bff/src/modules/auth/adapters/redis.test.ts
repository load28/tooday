import { beforeEach, describe, expect, it } from 'bun:test';
import type { RedisClient } from 'bun';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
import { describeRefreshKeyContract } from '#bff/modules/auth/adapters/refresh-key-contract';
import { hashRefreshToken } from '#bff/modules/auth/refresh-token';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';

const USER_ID = '00000000-0000-0000-0000-000000000001';
const TTL = { idleTtlMs: 60_000, absoluteTtlMs: 120_000, reuseGraceMs: 0 };

describe('RedisRefreshTokenStore 명령', () => {
  it('회전은 스크립트를 EVALSHA로 보낸다', async () => {
    const commands: Array<[string, string]> = [];
    const fake = {
      send: async (command: string, args: string[]) => {
        commands.push([command, args[2] ?? '']);
        return ['missing', '', ''];
      },
    };
    const store = new RedisRefreshTokenStore({ redis: fake as never, ...TTL });
    expect(await store.rotate('token')).toBeNull();
    expect(commands).toEqual([['EVALSHA', `refresh:${hashRefreshToken('token')}`]]);
  });

  it('폐기는 토큰으로 세션을 찾은 뒤, 세션의 토큰 목록 읽기와 삭제를 스크립트 하나로 보낸다', async () => {
    const commands: string[] = [];
    const fake = {
      get: async (key: string) => {
        commands.push(`GET ${key}`);
        return JSON.stringify({ userId: USER_ID, sessionId: 's1', absoluteExpiresAt: 1, superseded: false });
      },
      send: async (command: string, args: string[]) => {
        commands.push(`${command} ${args[2] ?? ''}`);
        return 1;
      },
    };
    const store = new RedisRefreshTokenStore({ redis: fake as never, ...TTL });
    await store.revoke('token');
    expect(commands).toEqual([`GET refresh:${hashRefreshToken('token')}`, 'EVALSHA session:s1']);
  });
  it('모든 사용자 폐기는 세션 키부터 지운다', async () => {
    const patterns: string[] = [];
    const fake = {
      send: async (command: string, args: string[]) => {
        if (command === 'SCAN') patterns.push(args[2] ?? '');
        return ['0', []];
      },
    };
    const store = new RedisRefreshTokenStore({ redis: fake as never, ...TTL });
    await store.revokeAll();
    expect(patterns).toEqual(['session:*', 'refresh:*', 'user-sessions:*']);
  });
});

// 전제(연결·격리)는 testRedis()가 관리한다. 여기선 redisTestUrl로 스킵만 선언한다.
describe.skipIf(!redisTestUrl)('RedisRefreshTokenStore (통합 — Redis 필요)', () => {
  let redis: RedisClient;

  beforeEach(async () => {
    redis = await testRedis(); // 전용 test DB를 FLUSHDB로 비워 테스트 간 격리
  });

  const make = ({
    idleTtlMs,
    absoluteTtlMs,
    reuseGraceMs = 0,
  }: {
    idleTtlMs: number;
    absoluteTtlMs: number;
    reuseGraceMs?: number;
  }) => new RedisRefreshTokenStore({ redis, idleTtlMs, absoluteTtlMs, reuseGraceMs });
  const LONG = { idleTtlMs: 60_000, absoluteTtlMs: 120_000 };
  const makeStores = async (options: { idleTtlMs: number; absoluteTtlMs: number; reuseGraceMs?: number }) => ({
    users: null,
    refreshTokens: make(options),
  });

  it('발급 후 회전하면 새 토큰을 주고 옛 토큰을 폐기한다', async () => {
    const store = make({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
    const issued = await store.issue(USER_ID);

    const rotated = await store.rotate(issued.token);
    expect(rotated?.userId).toBe(USER_ID);
    expect(rotated?.token).not.toBe(issued.token);
    expect(await store.rotate(issued.token)).toBeNull(); // 옛 토큰 재사용 불가
  });

  it('findRenewableUserId는 아직 바뀌지 않은 토큰의 사용자만 돌려준다', async () => {
    const store = make(LONG);
    const issued = await store.issue(USER_ID);
    expect(await store.findRenewableUserId(issued.token)).toBe(USER_ID);
    expect(await store.findRenewableUserId('unknown-token')).toBeNull();

    const rotated = await store.rotate(issued.token);
    if (!rotated) throw new Error('회전이 실패했다');
    expect(await store.findRenewableUserId(issued.token)).toBeNull();
    expect(await store.findRenewableUserId(rotated.token)).toBe(USER_ID);

    await store.revoke(rotated.token);
    expect(await store.findRenewableUserId(rotated.token)).toBeNull();
  });

  it('revokeAll은 SCAN 한 번에 오지 않는 수의 세션도 모두 지우고, 다른 기능의 키는 남긴다', async () => {
    const store = make(LONG);
    const userIds = Array.from({ length: 600 }, (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`);
    const sessions = await Promise.all(userIds.flatMap((userId) => [store.issue(userId), store.issue(userId)]));
    const others = ['svs:u1', 'ratelimit:login:ip', 'sse:u1'];
    for (const key of others) await redis.set(key, '1');

    await store.revokeAll();

    for (const pattern of ['refresh:*', 'session:*', 'user-sessions:*']) {
      expect(await redis.send('KEYS', [pattern])).toEqual([]);
    }
    for (const key of others) expect(await redis.get(key)).toBe('1');
    expect(await store.isSessionLive(sessions[0]?.sessionId ?? '')).toBe(false);
    expect(await store.rotate(sessions.at(-1)?.token ?? '')).toBeNull();
  });

  it('revokeAll이 동시에 두 번 돌아도 둘 다 성공하고 세션 키가 남지 않는다', async () => {
    const store = make(LONG);
    const sessions = await Promise.all(Array.from({ length: 1_200 }, (_, i) => store.issue(`user-${i % 300}`)));

    await Promise.all([store.revokeAll(), store.revokeAll()]);

    for (const pattern of ['refresh:*', 'session:*', 'user-sessions:*']) {
      expect(await redis.send('KEYS', [pattern])).toEqual([]);
    }
    expect(await store.isSessionLive(sessions[0]?.sessionId ?? '')).toBe(false);
  });

  it('revoke는 세션 전체를 무효화한다 (로그아웃)', async () => {
    const store = make({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
    const t1 = await store.issue(USER_ID);
    const t2 = await store.rotate(t1.token);
    if (!t2) throw new Error('회전이 실패했다');

    await store.revoke(t2.token);
    expect(await store.rotate(t2.token)).toBeNull();
  });

  it('폐기의 답을 잃어 다시 해도 성공이고, 폐기 앞뒤로 로그인한 다른 세션은 살아 있다 (T307)', async () => {
    const store = make(LONG);
    const old = await store.issue(USER_ID);
    const before = await store.issue(USER_ID);
    const answerLost = {
      get: (key: string) => redis.get(key),
      send: async (command: string, args: string[]) => {
        await redis.send(command, args);
        throw new Error('answer lost');
      },
    };
    const cutOff = new RedisRefreshTokenStore({ redis: answerLost as never, ...TTL });
    await expect(cutOff.revoke(old.token)).rejects.toThrow('answer lost');
    expect(await store.isSessionLive(old.sessionId)).toBe(false);
    const after = await store.issue(USER_ID);

    await store.revoke(old.token);
    for (const other of [before, after]) {
      expect(await store.isSessionLive(other.sessionId)).toBe(true);
      expect(await store.rotate(other.token)).not.toBeNull();
    }
  });

  it('회전된 옛 토큰을 재사용하면 세션 전체가 무효화된다 (재사용 탐지)', async () => {
    const store = make({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
    const t1 = await store.issue(USER_ID);
    const t2 = await store.rotate(t1.token);
    if (!t2) throw new Error('회전이 실패했다');
    expect(t2.sessionId).toBe(t1.sessionId);

    const detected: Array<{ userId: string; sessionId: string }> = [];
    expect(await store.rotate(t1.token, { onReuseDetected: (s) => detected.push(s) })).toBeNull(); // 옛 토큰 재사용 → 탈취 신호
    expect(detected).toEqual([{ userId: USER_ID, sessionId: t1.sessionId }]);
    expect(await store.rotate(t2.token)).toBeNull(); // 활성이던 t2도 함께 죽음
  });

  it('네이티브 TTL이 idle 만료 토큰을 자동 evict한다 (deleteExpired는 no-op)', async () => {
    const store = make({ idleTtlMs: 30, absoluteTtlMs: 120_000 });
    const issued = await store.issue(USER_ID);

    await Bun.sleep(60);
    expect(await store.rotate(issued.token)).toBeNull();
    expect(await store.deleteExpired()).toBe(0);
  });

  it('absolute 하드캡을 넘긴 토큰은 회전되지 않는다', async () => {
    const store = make({ idleTtlMs: 60_000, absoluteTtlMs: -1 });
    const issued = await store.issue(USER_ID);
    expect(await store.rotate(issued.token)).toBeNull();
  });

  it('absolute가 지난 토큰을 회전하면 세션 전체가 폐기된다', async () => {
    const store = make({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
    const t1 = await store.issue(USER_ID);
    const t2 = await store.rotate(t1.token);
    if (!t2) throw new Error('회전이 실패했다');
    const key = `refresh:${hashRefreshToken(t2.token)}`;
    const raw = await redis.get(key);
    if (!raw) throw new Error('회전된 토큰 레코드가 없다');
    await redis.set(key, JSON.stringify({ ...JSON.parse(raw), absoluteExpiresAt: Date.now() - 1 }), 'KEEPTTL');

    expect(await store.rotate(t2.token)).toBeNull();
    expect(await store.isSessionLive(t2.sessionId)).toBe(false);
    expect(await redis.exists(key)).toBe(false);
  });

  it('세션을 폐기하면 그 세션의 토큰 키가 하나도 남지 않는다 (로그아웃, 재사용 탐지)', async () => {
    const store = make(LONG);
    const loggedOut = await store.issue(USER_ID);
    const loggedOutNext = await store.rotate(loggedOut.token);
    await store.revoke(loggedOutNext?.token ?? '');
    expect(await redis.keys('refresh:*')).toEqual([]);

    const reused = await store.issue(USER_ID);
    await store.rotate(reused.token);
    expect(await store.rotate(reused.token)).toBeNull();
    expect(await redis.keys('refresh:*')).toEqual([]);
  });

  it('isSessionLive: 발급 시 live, 폐기하면 dead (즉시 무효화 근거)', async () => {
    const store = make({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
    const issued = await store.issue(USER_ID);

    expect(await store.isSessionLive(issued.sessionId)).toBe(true);
    expect(await store.isSessionLive(crypto.randomUUID())).toBe(false);

    await store.revoke(issued.token);
    expect(await store.isSessionLive(issued.sessionId)).toBe(false);
  });

  it('revokeAllForUser는 사용자 인덱스로 모든 세션을 폐기하고 다른 사용자는 남긴다 (T051 D)', async () => {
    const store = make({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
    const OTHER = '00000000-0000-0000-0000-000000000002';
    const a = await store.issue(USER_ID);
    const b = await store.issue(USER_ID);
    const b2 = await store.rotate(b.token);
    const other = await store.issue(OTHER);

    await store.revokeAllForUser(USER_ID);

    expect(await store.isSessionLive(a.sessionId)).toBe(false);
    expect(await store.isSessionLive(b.sessionId)).toBe(false);
    expect(await store.rotate(b2?.token ?? '')).toBeNull();
    expect(await store.isSessionLive(other.sessionId)).toBe(true);
    expect(await redis.exists(`user-sessions:${USER_ID}`)).toBe(false);
  });

  it('읽기와 제거 사이에 발급된 세션은 인덱스에 남아 다음 logoutAll로 폐기된다', async () => {
    const a = await make({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 }).issue(USER_ID);
    let concurrent: Awaited<ReturnType<RedisRefreshTokenStore['issue']>> | undefined;
    const store = new RedisRefreshTokenStore({
      redis,
      idleTtlMs: 60_000,
      absoluteTtlMs: 120_000,
      reuseGraceMs: 0,
      onAfterReadUserSessions: async () => {
        concurrent = await make({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 }).issue(USER_ID);
      },
    });

    await store.revokeAllForUser(USER_ID);

    expect(await store.isSessionLive(a.sessionId)).toBe(false);
    if (!concurrent) throw new Error('경합 세션이 발급되지 않았다');
    expect(await store.isSessionLive(concurrent.sessionId)).toBe(true);
    const remaining = await redis.smembers(`user-sessions:${USER_ID}`);
    expect(remaining.includes(concurrent.sessionId)).toBe(true);

    // 다음 logoutAll(훅 없는 일반 경로)이 인덱스에 남은 세션을 폐기한다 (DEL이었다면 고아가 되어 놓친다)
    await make({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 }).revokeAllForUser(USER_ID);
    expect(await store.isSessionLive(concurrent.sessionId)).toBe(false);
    expect(await store.rotate(concurrent.token)).toBeNull();
  });

  describeRefreshKeyContract({ makeStore: async (options) => ({ store: make(options), userId: USER_ID }) });

  it('세션 키가 없으면 같은 갱신 키로 다시 와도 새 토큰을 주지 않는다', async () => {
    const store = make(LONG);
    const old = await store.issue(USER_ID);
    await store.rotate(old.token, { refreshKey: 'k'.repeat(43) });
    await redis.del(`session:${old.sessionId}`);
    expect(await store.rotate(old.token, { refreshKey: 'k'.repeat(43) })).toBeNull();
  });

  it('저장소에는 새 토큰과 갱신 키의 원문이 없다', async () => {
    const store = make(LONG);
    const refreshKey = 'k'.repeat(43);
    const old = await store.issue(USER_ID);
    const next = await store.rotate(old.token, { refreshKey });
    if (!next) throw new Error('갱신이 거절됐다');
    const keys = await redis.keys('*');
    const values = await Promise.all(keys.filter((key) => key.startsWith('refresh:')).map((key) => redis.get(key)));
    const stored = JSON.stringify([keys, values]);
    expect(stored).toContain('successor');
    for (const secret of [refreshKey, old.token, next.token]) expect(stored).not.toContain(secret);
  });

  describe('동시 회전 (T063)', () => {
    it('같은 토큰을 동시에 두 번 회전하면 하나만 성공하고 세션은 살아 있다(유예 안)', async () => {
      const { refreshTokens } = await makeStores({ ...LONG, reuseGraceMs: 20_000 });
      const user = await Promise.resolve({ id: USER_ID });
      const t1 = await refreshTokens.issue(user.id);
      const detected: unknown[] = [];
      const results = await Promise.all([
        refreshTokens.rotate(t1.token, { onReuseDetected: (s) => detected.push(s) }),
        refreshTokens.rotate(t1.token, { onReuseDetected: (s) => detected.push(s) }),
      ]);
      const winners = results.filter((r) => r !== null);
      expect(winners).toHaveLength(1);
      expect(detected).toEqual([]);
      expect(await refreshTokens.isSessionLive(t1.sessionId)).toBe(true);
      // 이긴 쪽의 새 토큰은 계속 회전된다
      expect(await refreshTokens.rotate(winners[0]?.token ?? '')).not.toBeNull();
    });

    it('유예가 지난 재사용은 세션을 폐기한다', async () => {
      const { refreshTokens } = await makeStores({ ...LONG, reuseGraceMs: 50 });
      const user = await Promise.resolve({ id: USER_ID });
      const t1 = await refreshTokens.issue(user.id);
      expect(await refreshTokens.rotate(t1.token)).not.toBeNull();
      await Bun.sleep(80);
      expect(await refreshTokens.rotate(t1.token)).toBeNull();
      expect(await refreshTokens.isSessionLive(t1.sessionId)).toBe(false);
    });

    it('회전된 옛 토큰으로 폐기해도 회전이 만든 새 토큰까지 폐기된다', async () => {
      const store = make(LONG);
      const t1 = await store.issue(USER_ID);
      const rotated = await store.rotate(t1.token);

      await store.revoke(t1.token);

      expect(rotated).not.toBeNull();
      expect(await store.isSessionLive(t1.sessionId)).toBe(false);
      expect(await store.rotate(rotated?.token ?? '')).toBeNull();
    });

    it('세션 키가 없으면 그 세션에 남은 토큰으로 회전해도 세션이 되살아나지 않는다', async () => {
      const store = make(LONG);
      const t1 = await store.issue(USER_ID);
      await redis.del(`session:${t1.sessionId}`);

      expect(await store.rotate(t1.token)).toBeNull();
      expect(await store.isSessionLive(t1.sessionId)).toBe(false);
    });
  });
});
